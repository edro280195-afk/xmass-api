import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  Ip,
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
import { InviteService } from './invite.service.js';
import { RateLimitService } from './rate-limit.service.js';
import { type AuthPayload, TokenService } from './token.service.js';

const MAX_PIN_FAILURES_PER_FAMILY = 6;
const MAX_PIN_FAILURES_PER_CLIENT = 20;
const MAX_MEMBERS_PER_FAMILY = 20;
const MAX_TEXT_LENGTH = 60;

type MemberRow = typeof members.$inferSelect;
type FamilyRow = typeof familyGroups.$inferSelect;

@Controller('auth')
export class AuthController {
  constructor(
    private readonly dbService: DatabaseService,
    private readonly tokenService: TokenService,
    private readonly inviteService: InviteService,
    private readonly rateLimit: RateLimitService,
  ) {}

  /** Lista para la pantalla de acceso. Solo con el código de invitación. */
  @Get('families')
  async listFamiliesForLogin(
    @Headers('x-invite-code') inviteCode: string | undefined,
    @Ip() ip: string,
  ) {
    await this.inviteService.assertValid(inviteCode, ip);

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
          .map((m) => ({ id: m.id, fullName: m.fullName, isAdult: m.isAdult })),
      })),
    };
  }

  @Post('register-family')
  async registerFamily(
    @Body()
    body: {
      name?: string;
      alias?: string;
      avatarEmoji?: string;
      accentColor?: string;
      pin?: string;
      members?: Array<{ fullName: string; isAdult?: boolean }>;
      selectedMemberIndex?: number;
    },
    @Headers('x-invite-code') inviteCode: string | undefined,
    @Ip() ip: string,
  ) {
    await this.inviteService.assertValid(inviteCode, ip);

    const name = body.name?.trim().slice(0, MAX_TEXT_LENGTH);
    const alias = body.alias?.trim().slice(0, MAX_TEXT_LENGTH);
    const pin = body.pin?.trim();

    if (!name) {
      throw new BadRequestException('Escribe el nombre de tu familia (ej. Familia López Ruiz)');
    }
    if (!alias) {
      throw new BadRequestException('Elige o escribe un alias navideño para tu equipo');
    }
    if (!pin || !/^\d{4}$/.test(pin)) {
      throw new BadRequestException('Configura un PIN de exactamente 4 dígitos numéricos');
    }

    const cleanMembers = (Array.isArray(body.members) ? body.members : [])
      .map((m) => ({
        fullName: m.fullName?.trim().slice(0, MAX_TEXT_LENGTH) || '',
        isAdult: m.isAdult ?? true,
      }))
      .filter((m) => m.fullName.length > 0);

    if (cleanMembers.length === 0) {
      throw new BadRequestException('Agrega al menos un integrante de tu familia');
    }
    if (cleanMembers.length > MAX_MEMBERS_PER_FAMILY) {
      throw new BadRequestException(
        `Puedes registrar hasta ${MAX_MEMBERS_PER_FAMILY} integrantes por familia`,
      );
    }

    const existingFamilies = await this.dbService.db.select().from(familyGroups);
    const duplicate = existingFamilies.find(
      (f) => f.name.trim().toLowerCase() === name.toLowerCase(),
    );
    if (duplicate) {
      throw new BadRequestException(
        `Ya existe "${duplicate.name}". Selecciónala en la lista principal para entrar.`,
      );
    }

    const [createdFamily] = await this.dbService.db
      .insert(familyGroups)
      .values({
        name,
        alias,
        avatarEmoji: body.avatarEmoji?.trim() || 'snowflake',
        accentColor: body.accentColor?.trim() || '#e11d38',
        pin,
      })
      .returning();

    const selectedIndex = Math.min(
      Math.max(Number(body.selectedMemberIndex) || 0, 0),
      cleanMembers.length - 1,
    );

    // La asistencia queda pendiente: registrarse no significa confirmar que van.
    const createdMembers: MemberRow[] = [];
    for (const [index, m] of cleanMembers.entries()) {
      const [inserted] = await this.dbService.db
        .insert(members)
        .values({
          familyGroupId: createdFamily.id,
          fullName: m.fullName,
          isAdult: m.isAdult,
          isAdmin: false,
          rsvpStatus: 'PENDING',
          onboardingSeen: index === selectedIndex,
        })
        .returning();
      createdMembers.push(inserted);
    }

    return this.buildSession(createdMembers[selectedIndex], createdFamily, true);
  }

  @Post('login')
  async login(
    @Body() body: { memberId?: string; pin?: string },
    @Headers('x-invite-code') inviteCode: string | undefined,
    @Ip() ip: string,
  ) {
    await this.inviteService.assertValid(inviteCode, ip);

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

    const familyKey = `pin:${family.id}`;
    const clientKey = `pin-client:${ip}`;
    this.rateLimit.assertAllowed(familyKey, MAX_PIN_FAILURES_PER_FAMILY);
    this.rateLimit.assertAllowed(clientKey, MAX_PIN_FAILURES_PER_CLIENT);

    const [config] = await this.dbService.db
      .select()
      .from(eventConfig)
      .where(eq(eventConfig.id, 'navidad-2026'));

    let pinJustCreated = false;
    const isGlobalMode = config?.pinMode === 'GLOBAL';
    const expectedPin = isGlobalMode ? config?.sharedPin : family.pin;

    if (!expectedPin) {
      if (isGlobalMode) {
        // El PIN de todos lo define el organizador, no quien llegue primero.
        throw new UnauthorizedException(
          'El organizador todavía no configura el PIN. Pídeselo y vuelve a intentar.',
        );
      }
      await this.dbService.db
        .update(familyGroups)
        .set({ pin })
        .where(eq(familyGroups.id, family.id));
      pinJustCreated = true;
    } else if (expectedPin !== pin) {
      this.rateLimit.registerFailure(familyKey);
      this.rateLimit.registerFailure(clientKey);
      throw new UnauthorizedException(
        'PIN incorrecto. Si lo olvidaste, pídeselo al organizador.',
      );
    }

    this.rateLimit.clear(familyKey);
    this.rateLimit.clear(clientKey);
    return this.buildSession(member, family, pinJustCreated);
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
      member: this.toPublicMember(member),
      family: family ? this.toPublicFamily(family) : null,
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

  private buildSession(member: MemberRow, family: FamilyRow, pinJustCreated: boolean) {
    const token = this.tokenService.sign({
      memberId: member.id,
      familyGroupId: family.id,
      fullName: member.fullName,
      isAdmin: member.isAdmin,
    });

    return {
      token,
      pinJustCreated,
      member: this.toPublicMember(member),
      family: this.toPublicFamily(family),
    };
  }

  private toPublicMember(member: MemberRow) {
    return {
      id: member.id,
      fullName: member.fullName,
      isAdult: member.isAdult,
      isAdmin: member.isAdmin,
      rsvpStatus: member.rsvpStatus,
      onboardingSeen: member.onboardingSeen,
      secretSantaOptIn: member.secretSantaOptIn,
      wishlist: member.wishlist,
    };
  }

  private toPublicFamily(family: FamilyRow) {
    return {
      id: family.id,
      name: family.name,
      alias: family.alias,
      avatarEmoji: family.avatarEmoji,
      accentColor: family.accentColor,
    };
  }
}
