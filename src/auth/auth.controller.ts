import {
  BadRequestException,
  Body,
  Controller,
  Get,
  NotFoundException,
  Patch,
  Post,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { asc, eq } from 'drizzle-orm';
import { DatabaseService } from '../db/database.service.js';
import { eventConfig, familyGroups, members } from '../db/schema.js';
import { AuthGuard, CurrentUser } from './auth.guard.js';
import { type AuthPayload, TokenService } from './token.service.js';

@Controller('auth')
export class AuthController {
  constructor(
    private readonly dbService: DatabaseService,
    private readonly tokenService: TokenService,
  ) {}

  @Get('families')
  async listPublicFamilies() {
    const [config] = await this.dbService.db
      .select()
      .from(eventConfig)
      .where(eq(eventConfig.id, 'navidad-2026'));

    const families = await this.dbService.db
      .select()
      .from(familyGroups)
      .orderBy(asc(familyGroups.createdAt));

    const allMembers = await this.dbService.db
      .select()
      .from(members)
      .orderBy(asc(members.createdAt));

    return {
      pinMode: config?.pinMode ?? 'FAMILY',
      hasGlobalPin: Boolean(config?.sharedPin),
      families: families.map((f) => ({
        id: f.id,
        name: f.name,
        alias: f.alias,
        avatarEmoji: f.avatarEmoji,
        accentColor: f.accentColor,
        hasPin: config?.pinMode === 'GLOBAL' ? Boolean(config?.sharedPin) : Boolean(f.pin),
        members: allMembers
          .filter((m) => m.familyGroupId === f.id)
          .map((m) => ({
            id: m.id,
            fullName: m.fullName,
            isAdult: m.isAdult,
            isAdmin: m.isAdmin,
            rsvpStatus: m.rsvpStatus,
          })),
      })),
    };
  }

  @Post('login')
  async login(@Body() body: { memberId?: string; pin?: string }) {
    const memberId = body.memberId?.trim();
    const pin = body.pin?.trim();

    if (!memberId || !pin) {
      throw new BadRequestException('Selecciona tu nombre e ingresa el PIN de 4 dígitos');
    }
    if (!/^\d{4}$/.test(pin)) {
      throw new BadRequestException('El PIN debe tener exactamente 4 dígitos numéricos');
    }

    const [member] = await this.dbService.db
      .select()
      .from(members)
      .where(eq(members.id, memberId));

    if (!member) {
      throw new NotFoundException('Integrante no encontrado');
    }

    const [family] = await this.dbService.db
      .select()
      .from(familyGroups)
      .where(eq(familyGroups.id, member.familyGroupId));

    if (!family) {
      throw new NotFoundException('Grupo familiar no encontrado');
    }

    const [config] = await this.dbService.db
      .select()
      .from(eventConfig)
      .where(eq(eventConfig.id, 'navidad-2026'));

    let pinJustCreated = false;
    const pinMode = config?.pinMode ?? 'FAMILY';

    if (pinMode === 'GLOBAL') {
      if (!config?.sharedPin) {
        await this.dbService.db
          .update(eventConfig)
          .set({ sharedPin: pin, updatedAt: new Date() })
          .where(eq(eventConfig.id, 'navidad-2026'));
        pinJustCreated = true;
      } else if (config.sharedPin !== pin) {
        throw new UnauthorizedException(
          'PIN incorrecto. Si lo olvidaste, pídeselo al organizador.',
        );
      }
    } else {
      if (!family.pin) {
        await this.dbService.db
          .update(familyGroups)
          .set({ pin })
          .where(eq(familyGroups.id, family.id));
        pinJustCreated = true;
      } else if (family.pin !== pin) {
        throw new UnauthorizedException(
          'PIN incorrecto para esta familia. Si lo olvidaste, pídeselo al organizador.',
        );
      }
    }

    const token = this.tokenService.sign({
      memberId: member.id,
      familyGroupId: family.id,
      fullName: member.fullName,
      isAdmin: member.isAdmin,
    });

    return {
      token,
      pinJustCreated,
      member: {
        id: member.id,
        fullName: member.fullName,
        isAdult: member.isAdult,
        isAdmin: member.isAdmin,
        rsvpStatus: member.rsvpStatus,
        onboardingSeen: member.onboardingSeen,
        secretSantaOptIn: member.secretSantaOptIn,
        wishlist: member.wishlist,
      },
      family: {
        id: family.id,
        name: family.name,
        alias: family.alias,
        avatarEmoji: family.avatarEmoji,
        accentColor: family.accentColor,
      },
    };
  }

  @Get('me')
  @UseGuards(AuthGuard)
  async me(@CurrentUser() user: AuthPayload) {
    const [member] = await this.dbService.db
      .select()
      .from(members)
      .where(eq(members.id, user.memberId));

    if (!member) {
      throw new UnauthorizedException('Integrante ya no existe');
    }

    const [family] = await this.dbService.db
      .select()
      .from(familyGroups)
      .where(eq(familyGroups.id, member.familyGroupId));

    return {
      member: {
        id: member.id,
        fullName: member.fullName,
        isAdult: member.isAdult,
        isAdmin: member.isAdmin,
        rsvpStatus: member.rsvpStatus,
        onboardingSeen: member.onboardingSeen,
        secretSantaOptIn: member.secretSantaOptIn,
        wishlist: member.wishlist,
      },
      family: family
        ? {
            id: family.id,
            name: family.name,
            alias: family.alias,
            avatarEmoji: family.avatarEmoji,
            accentColor: family.accentColor,
          }
        : null,
    };
  }

  @Patch('onboarding')
  @UseGuards(AuthGuard)
  async completeOnboarding(
    @CurrentUser() user: AuthPayload,
    @Body() body: { seen?: boolean },
  ) {
    const seen = body.seen ?? true;
    await this.dbService.db
      .update(members)
      .set({ onboardingSeen: seen })
      .where(eq(members.id, user.memberId));
    return { onboardingSeen: seen };
  }
}
