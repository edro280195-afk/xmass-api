import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { asc, eq } from 'drizzle-orm';
import { AdminGuard, AuthGuard, CurrentUser, OptionalAuthGuard } from '../auth/auth.guard.js';
import type { AuthPayload } from '../auth/token.service.js';
import { DatabaseService } from '../db/database.service.js';
import { familyGroups, members } from '../db/schema.js';
import { AliasGeneratorService } from './alias-generator.service.js';

@Controller('families')
export class FamiliesController {
  constructor(
    private readonly dbService: DatabaseService,
    private readonly aliasGenerator: AliasGeneratorService,
  ) {}

  @Get('alias-suggestions')
  async getAliasSuggestions(@Query('count') countParam?: string) {
    const count = Math.min(Math.max(Number(countParam) || 6, 1), 15);
    const existing = await this.dbService.db
      .select({ alias: familyGroups.alias })
      .from(familyGroups);
    return {
      suggestions: this.aliasGenerator.generateSuggestions(
        count,
        existing.map((e) => e.alias),
      ),
    };
  }

  @Get()
  @UseGuards(OptionalAuthGuard)
  async listFamilies(@CurrentUser() user?: AuthPayload) {
    const families = await this.dbService.db
      .select()
      .from(familyGroups)
      .orderBy(asc(familyGroups.createdAt));

    const allMembers = await this.dbService.db
      .select()
      .from(members)
      .orderBy(asc(members.createdAt));

    const isAdmin = Boolean(user?.isAdmin);

    return families.map((f) => ({
      id: f.id,
      name: f.name,
      alias: f.alias,
      avatarEmoji: f.avatarEmoji,
      accentColor: f.accentColor,
      hasPin: Boolean(f.pin),
      ...(isAdmin ? { pin: f.pin } : {}),
      members: allMembers
        .filter((m) => m.familyGroupId === f.id)
        .map((m) => ({
          id: m.id,
          familyGroupId: m.familyGroupId,
          fullName: m.fullName,
          isAdult: m.isAdult,
          isAdmin: m.isAdmin,
          rsvpStatus: m.rsvpStatus,
          secretSantaOptIn: m.secretSantaOptIn,
          wishlist: m.wishlist,
        })),
    }));
  }

  @Post()
  @UseGuards(AuthGuard, AdminGuard)
  async createFamily(
    @Body()
    body: {
      name?: string;
      alias?: string;
      avatarEmoji?: string;
      accentColor?: string;
      pin?: string | null;
      members?: Array<{ fullName: string; isAdult?: boolean; isAdmin?: boolean }>;
    },
  ) {
    const name = body.name?.trim();
    if (!name) throw new BadRequestException('El nombre de la familia es obligatorio');

    const pin = body.pin?.trim() || null;
    if (pin && !/^\d{4}$/.test(pin)) {
      throw new BadRequestException('El PIN debe ser de 4 dígitos o quedar vacío');
    }

    let alias = body.alias?.trim();
    if (!alias) {
      const [suggestion] = this.aliasGenerator.generateSuggestions(1);
      alias = suggestion.alias;
    }

    const [created] = await this.dbService.db
      .insert(familyGroups)
      .values({
        name,
        alias,
        avatarEmoji: body.avatarEmoji?.trim() || '🎄',
        accentColor: body.accentColor?.trim() || '#c81e32',
        pin,
      })
      .returning();

    const createdMembers = [];
    if (Array.isArray(body.members) && body.members.length > 0) {
      for (const m of body.members) {
        const fullName = m.fullName?.trim();
        if (!fullName) continue;
        const [inserted] = await this.dbService.db
          .insert(members)
          .values({
            familyGroupId: created.id,
            fullName,
            isAdult: m.isAdult ?? true,
            isAdmin: m.isAdmin ?? false,
          })
          .returning();
        createdMembers.push(inserted);
      }
    }

    return { ...created, members: createdMembers };
  }

  @Patch(':id')
  @UseGuards(AuthGuard)
  async updateFamily(
    @Param('id') id: string,
    @CurrentUser() user: AuthPayload,
    @Body()
    body: {
      name?: string;
      alias?: string;
      avatarEmoji?: string;
      accentColor?: string;
      pin?: string | null;
    },
  ) {
    const [existing] = await this.dbService.db
      .select()
      .from(familyGroups)
      .where(eq(familyGroups.id, id));

    if (!existing) throw new NotFoundException('Familia no encontrada');

    const isSameFamily = user.familyGroupId === id;
    if (!user.isAdmin && !isSameFamily) {
      throw new ForbiddenException('Solo puedes editar el alias de tu propia familia');
    }

    const updates: Partial<typeof familyGroups.$inferInsert> = {};
    if (body.alias !== undefined && body.alias.trim()) {
      updates.alias = body.alias.trim();
    }
    if (body.avatarEmoji !== undefined && body.avatarEmoji.trim()) {
      updates.avatarEmoji = body.avatarEmoji.trim();
    }
    if (body.accentColor !== undefined && body.accentColor.trim()) {
      updates.accentColor = body.accentColor.trim();
    }

    if (user.isAdmin) {
      if (body.name !== undefined && body.name.trim()) {
        updates.name = body.name.trim();
      }
      if (body.pin !== undefined) {
        const cleanPin = body.pin === null ? null : body.pin.trim() || null;
        if (cleanPin && !/^\d{4}$/.test(cleanPin)) {
          throw new BadRequestException('El PIN debe tener exactamente 4 dígitos');
        }
        updates.pin = cleanPin;
      }
    }

    const [updated] = await this.dbService.db
      .update(familyGroups)
      .set(updates)
      .where(eq(familyGroups.id, id))
      .returning();

    return user.isAdmin
      ? updated
      : {
          id: updated.id,
          name: updated.name,
          alias: updated.alias,
          avatarEmoji: updated.avatarEmoji,
          accentColor: updated.accentColor,
          hasPin: Boolean(updated.pin),
        };
  }

  @Delete(':id')
  @UseGuards(AuthGuard, AdminGuard)
  async deleteFamily(@Param('id') id: string) {
    await this.dbService.db.delete(familyGroups).where(eq(familyGroups.id, id));
    return { deleted: true };
  }

  @Post(':id/members')
  @UseGuards(AuthGuard, AdminGuard)
  async addMember(
    @Param('id') familyId: string,
    @Body() body: { fullName?: string; isAdult?: boolean; isAdmin?: boolean },
  ) {
    const fullName = body.fullName?.trim();
    if (!fullName) throw new BadRequestException('El nombre del integrante es obligatorio');

    const [created] = await this.dbService.db
      .insert(members)
      .values({
        familyGroupId: familyId,
        fullName,
        isAdult: body.isAdult ?? true,
        isAdmin: body.isAdmin ?? false,
      })
      .returning();

    return created;
  }

  @Patch('members/:memberId')
  @UseGuards(AuthGuard)
  async updateMember(
    @Param('memberId') memberId: string,
    @CurrentUser() user: AuthPayload,
    @Body()
    body: {
      fullName?: string;
      isAdult?: boolean;
      isAdmin?: boolean;
      rsvpStatus?: 'PENDING' | 'CONFIRMED' | 'DECLINED';
    },
  ) {
    const [target] = await this.dbService.db
      .select()
      .from(members)
      .where(eq(members.id, memberId));

    if (!target) throw new NotFoundException('Integrante no encontrado');

    const isSameFamily = target.familyGroupId === user.familyGroupId;
    if (!user.isAdmin && !isSameFamily) {
      throw new ForbiddenException('Solo puedes actualizar integrantes de tu familia');
    }

    const updates: Partial<typeof members.$inferInsert> = {};
    if (body.rsvpStatus && ['PENDING', 'CONFIRMED', 'DECLINED'].includes(body.rsvpStatus)) {
      updates.rsvpStatus = body.rsvpStatus;
    }

    if (user.isAdmin) {
      if (body.fullName?.trim()) updates.fullName = body.fullName.trim();
      if (typeof body.isAdult === 'boolean') updates.isAdult = body.isAdult;
      if (typeof body.isAdmin === 'boolean') updates.isAdmin = body.isAdmin;
    }

    const [updated] = await this.dbService.db
      .update(members)
      .set(updates)
      .where(eq(members.id, memberId))
      .returning();

    return updated;
  }

  @Delete('members/:memberId')
  @UseGuards(AuthGuard, AdminGuard)
  async deleteMember(@Param('memberId') memberId: string) {
    await this.dbService.db.delete(members).where(eq(members.id, memberId));
    return { deleted: true };
  }
}
