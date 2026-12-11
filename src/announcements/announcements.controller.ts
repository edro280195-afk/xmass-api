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
  UseGuards,
} from '@nestjs/common';
import { and, desc, eq } from 'drizzle-orm';
import { AuthGuard, CurrentUser } from '../auth/auth.guard.js';
import type { AuthPayload } from '../auth/token.service.js';
import { DatabaseService } from '../db/database.service.js';
import { announcements, familyGroups, members } from '../db/schema.js';
import { announcementMessage } from '../notifications/messages.js';
import { NotificationsService } from '../notifications/notifications.service.js';

@Controller('announcements')
@UseGuards(AuthGuard)
export class AnnouncementsController {
  constructor(
    private readonly dbService: DatabaseService,
    private readonly notifications: NotificationsService,
  ) {}

  @Get()
  async list(@CurrentUser() user: AuthPayload) {
    const [items, allMembers, allFamilies] = await Promise.all([
      this.dbService.db
        .select()
        .from(announcements)
        .where(eq(announcements.eventId, user.eventId))
        .orderBy(desc(announcements.pinned), desc(announcements.createdAt)),
      this.dbService.db.select().from(members).where(eq(members.eventId, user.eventId)),
      this.dbService.db
        .select()
        .from(familyGroups)
        .where(eq(familyGroups.eventId, user.eventId)),
    ]);

    const memberMap = new Map(allMembers.map((m) => [m.id, m]));
    const familyMap = new Map(allFamilies.map((f) => [f.id, f]));

    return items.map((a) => {
      const author = a.authorMemberId ? memberMap.get(a.authorMemberId) : null;
      const family = author ? familyMap.get(author.familyGroupId) : null;
      return {
        ...a,
        authorName: author?.fullName ?? 'Familia',
        authorFamilyAlias: family?.alias ?? '',
      };
    });
  }

  @Post()
  async create(
    @CurrentUser() user: AuthPayload,
    @Body() body: { title?: string; body?: string; emoji?: string; pinned?: boolean },
  ) {
    const title = body.title?.trim();
    const content = body.body?.trim();
    if (!title || !content) {
      throw new BadRequestException('Título y mensaje son obligatorios');
    }

    const [created] = await this.dbService.db
      .insert(announcements)
      .values({
        eventId: user.eventId,
        title,
        body: content,
        emoji: body.emoji?.trim() || '',
        pinned: user.isAdmin ? Boolean(body.pinned) : false,
        authorMemberId: user.memberId,
      })
      .returning();

    void this.notifications.announce(
      user.eventId,
      announcementMessage(title, content),
      user.memberId,
    );
    return created;
  }

  @Patch(':id')
  async update(
    @Param('id') id: string,
    @CurrentUser() user: AuthPayload,
    @Body() body: { title?: string; body?: string; emoji?: string; pinned?: boolean },
  ) {
    const existing = await this.findAnnouncement(id, user.eventId);
    if (!user.isAdmin && existing.authorMemberId !== user.memberId) {
      throw new ForbiddenException('No tienes permiso para editar este aviso');
    }

    const updates: Partial<typeof announcements.$inferInsert> = {};
    if (body.title?.trim()) updates.title = body.title.trim();
    if (body.body?.trim()) updates.body = body.body.trim();
    if (body.emoji?.trim()) updates.emoji = body.emoji.trim();
    if (user.isAdmin && typeof body.pinned === 'boolean') updates.pinned = body.pinned;

    const [updated] = await this.dbService.db
      .update(announcements)
      .set(updates)
      .where(eq(announcements.id, id))
      .returning();

    return updated;
  }

  @Delete(':id')
  async remove(@Param('id') id: string, @CurrentUser() user: AuthPayload) {
    const existing = await this.findAnnouncement(id, user.eventId);
    if (!user.isAdmin && existing.authorMemberId !== user.memberId) {
      throw new ForbiddenException('No tienes permiso para eliminar este aviso');
    }

    await this.dbService.db.delete(announcements).where(eq(announcements.id, id));
    return { deleted: true };
  }

  /** Busca solo dentro de la celebración: lo de otra familia "no existe". */
  private async findAnnouncement(id: string, eventId: string) {
    const [item] = await this.dbService.db
      .select()
      .from(announcements)
      .where(and(eq(announcements.id, id), eq(announcements.eventId, eventId)));
    if (!item) throw new NotFoundException('Aviso no encontrado');
    return item;
  }
}
