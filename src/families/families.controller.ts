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
import { and, asc, eq } from 'drizzle-orm';
import { AdminGuard, AuthGuard, CurrentUser } from '../auth/auth.guard.js';
import type { AuthPayload } from '../auth/token.service.js';
import { cleanText } from '../common/text.js';
import { DatabaseService } from '../db/database.service.js';
import { familyGroups, members } from '../db/schema.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { CloudPhotoStorage } from '../photos/cloud-storage.js';
import { removeWishPhotos } from '../wishlist/wish-photos.js';
import { AliasGeneratorService } from './alias-generator.service.js';

@Controller('families')
export class FamiliesController {
  constructor(
    private readonly dbService: DatabaseService,
    private readonly aliasGenerator: AliasGeneratorService,
    private readonly cloud: CloudPhotoStorage,
    private readonly notifications: NotificationsService,
  ) {}

  /** Ideas de apodo. No necesita sesión porque se usa al registrarse. */
  @Get('alias-suggestions')
  getAliasSuggestions(@Query('count') countParam?: string) {
    const count = Math.min(Math.max(Number(countParam) || 6, 1), 15);
    return { suggestions: this.aliasGenerator.generateSuggestions(count) };
  }

  @Get()
  @UseGuards(AuthGuard)
  async listFamilies(@CurrentUser() user: AuthPayload) {
    const [families, people] = await Promise.all([
      this.dbService.db
        .select()
        .from(familyGroups)
        .where(eq(familyGroups.eventId, user.eventId))
        .orderBy(asc(familyGroups.createdAt)),
      this.dbService.db
        .select()
        .from(members)
        .where(eq(members.eventId, user.eventId))
        .orderBy(asc(members.createdAt)),
    ]);

    return families.map((f) => ({
      id: f.id,
      name: f.name,
      alias: f.alias,
      avatarEmoji: f.avatarEmoji,
      accentColor: f.accentColor,
      hasPin: Boolean(f.pin),
      ...(user.isAdmin ? { pin: f.pin } : {}),
      members: people
        .filter((m) => m.familyGroupId === f.id)
        .map((m) => ({
          id: m.id,
          familyGroupId: m.familyGroupId,
          fullName: m.fullName,
          isAdult: m.isAdult,
          isAdmin: m.isAdmin,
          rsvpStatus: m.rsvpStatus,
          secretSantaOptIn: m.secretSantaOptIn,
        })),
    }));
  }

  @Post()
  @UseGuards(AuthGuard, AdminGuard)
  async createFamily(
    @CurrentUser() user: AuthPayload,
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
    const name = cleanText(body.name, 60);
    if (!name) throw new BadRequestException('El nombre de la familia es obligatorio');

    const pin = body.pin?.trim() || null;
    if (pin && !/^\d{4}$/.test(pin)) {
      throw new BadRequestException('El PIN debe ser de 4 dígitos o quedar vacío');
    }

    let alias = cleanText(body.alias, 60);
    if (!alias) {
      const [suggestion] = this.aliasGenerator.generateSuggestions(1);
      alias = suggestion.alias;
    }

    const [created] = await this.dbService.db
      .insert(familyGroups)
      .values({
        eventId: user.eventId,
        name,
        alias,
        avatarEmoji: cleanText(body.avatarEmoji, 24) || 'pine',
        accentColor: cleanText(body.accentColor, 24) || '#e11d38',
        pin,
      })
      .returning();

    const createdMembers = [];
    for (const m of Array.isArray(body.members) ? body.members : []) {
      const fullName = cleanText(m?.fullName, 60);
      if (!fullName) continue;
      const [inserted] = await this.dbService.db
        .insert(members)
        .values({
          eventId: user.eventId,
          familyGroupId: created.id,
          fullName,
          isAdult: m.isAdult ?? true,
          isAdmin: m.isAdmin ?? false,
        })
        .returning();
      createdMembers.push(inserted);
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
    await this.findFamily(id, user.eventId);

    if (!user.isAdmin && user.familyGroupId !== id) {
      throw new ForbiddenException('Solo puedes editar el alias de tu propia familia');
    }

    const updates: Partial<typeof familyGroups.$inferInsert> = {};
    if (cleanText(body.alias, 60)) updates.alias = cleanText(body.alias, 60);
    if (cleanText(body.avatarEmoji, 24)) updates.avatarEmoji = cleanText(body.avatarEmoji, 24);
    if (cleanText(body.accentColor, 24)) updates.accentColor = cleanText(body.accentColor, 24);

    if (user.isAdmin) {
      if (cleanText(body.name, 60)) updates.name = cleanText(body.name, 60);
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
      .where(and(eq(familyGroups.id, id), eq(familyGroups.eventId, user.eventId)))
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
  async deleteFamily(@Param('id') id: string, @CurrentUser() user: AuthPayload) {
    await this.findFamily(id, user.eventId);

    const people = await this.dbService.db
      .select({ id: members.id })
      .from(members)
      .where(and(eq(members.familyGroupId, id), eq(members.eventId, user.eventId)));
    const ids = people.map((p) => p.id);

    await this.assertSomeoneStillOrganizes(user.eventId, ids);
    await removeWishPhotos(this.dbService, this.cloud, ids);
    await this.dbService.db
      .delete(familyGroups)
      .where(and(eq(familyGroups.id, id), eq(familyGroups.eventId, user.eventId)));
    return { deleted: true };
  }

  /** Quien organiza agrega a cualquiera; los demás, solo a su propia casa. */
  @Post(':id/members')
  @UseGuards(AuthGuard)
  async addMember(
    @Param('id') familyId: string,
    @CurrentUser() user: AuthPayload,
    @Body() body: { fullName?: string; isAdult?: boolean; isAdmin?: boolean },
  ) {
    const fullName = cleanText(body.fullName, 60);
    if (!fullName) throw new BadRequestException('El nombre del integrante es obligatorio');
    await this.findFamily(familyId, user.eventId);
    if (!user.isAdmin && user.familyGroupId !== familyId) {
      throw new ForbiddenException('Solo puedes agregar gente a tu casa');
    }

    const [created] = await this.dbService.db
      .insert(members)
      .values({
        eventId: user.eventId,
        familyGroupId: familyId,
        fullName,
        isAdult: body.isAdult ?? true,
        // Nombrar organizadores sigue siendo cosa de quien organiza.
        isAdmin: user.isAdmin && body.isAdmin === true,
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
    const target = await this.findMember(memberId, user.eventId);

    if (!user.isAdmin && target.familyGroupId !== user.familyGroupId) {
      throw new ForbiddenException('Solo puedes actualizar integrantes de tu familia');
    }

    const updates: Partial<typeof members.$inferInsert> = {};
    if (body.rsvpStatus && ['PENDING', 'CONFIRMED', 'DECLINED'].includes(body.rsvpStatus)) {
      updates.rsvpStatus = body.rsvpStatus;
    }

    if (user.isAdmin) {
      if (cleanText(body.fullName, 60)) updates.fullName = cleanText(body.fullName, 60);
      if (typeof body.isAdult === 'boolean') updates.isAdult = body.isAdult;
      if (typeof body.isAdmin === 'boolean') {
        if (target.isAdmin && !body.isAdmin) {
          await this.assertSomeoneStillOrganizes(user.eventId, [memberId]);
        }
        updates.isAdmin = body.isAdmin;
      }
    }

    const [updated] = await this.dbService.db
      .update(members)
      .set(updates)
      .where(and(eq(members.id, memberId), eq(members.eventId, user.eventId)))
      .returning();

    const answer = updates.rsvpStatus;
    if (answer && answer !== target.rsvpStatus && answer !== 'PENDING') {
      this.notifications.attendanceChanged(user, answer === 'CONFIRMED', target.fullName);
    }
    return updated;
  }

  @Delete('members/:memberId')
  @UseGuards(AuthGuard, AdminGuard)
  async deleteMember(@Param('memberId') memberId: string, @CurrentUser() user: AuthPayload) {
    await this.findMember(memberId, user.eventId);
    await this.assertSomeoneStillOrganizes(user.eventId, [memberId]);
    await removeWishPhotos(this.dbService, this.cloud, [memberId]);
    await this.dbService.db
      .delete(members)
      .where(and(eq(members.id, memberId), eq(members.eventId, user.eventId)));
    return { deleted: true };
  }

  /** Busca solo dentro de la celebración: lo de otra familia "no existe". */
  private async findFamily(id: string, eventId: string) {
    const [family] = await this.dbService.db
      .select()
      .from(familyGroups)
      .where(and(eq(familyGroups.id, id), eq(familyGroups.eventId, eventId)));
    if (!family) throw new NotFoundException('Familia no encontrada');
    return family;
  }

  private async findMember(id: string, eventId: string) {
    const [member] = await this.dbService.db
      .select()
      .from(members)
      .where(and(eq(members.id, id), eq(members.eventId, eventId)));
    if (!member) throw new NotFoundException('Integrante no encontrado');
    return member;
  }

  /** Una celebración sin organizador ya no se podría administrar. */
  private async assertSomeoneStillOrganizes(eventId: string, leaving: string[]): Promise<void> {
    const admins = await this.dbService.db
      .select({ id: members.id })
      .from(members)
      .where(and(eq(members.eventId, eventId), eq(members.isAdmin, true)));
    if (!admins.some((a) => !leaving.includes(a.id))) {
      throw new BadRequestException(
        'Primero nombra a otra persona como organizador; la celebración no puede quedarse sin uno.',
      );
    }
  }
}
