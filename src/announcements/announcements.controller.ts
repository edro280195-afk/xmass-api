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
import { desc, eq } from 'drizzle-orm';
import { AuthGuard, CurrentUser } from '../auth/auth.guard.js';
import type { AuthPayload } from '../auth/token.service.js';
import { DatabaseService } from '../db/database.service.js';
import { announcements, familyGroups, members } from '../db/schema.js';

@Controller('announcements')
@UseGuards(AuthGuard)
export class AnnouncementsController {
  constructor(private readonly dbService: DatabaseService) {}

  @Get()
  async list() {
    const [items, allMembers, allFamilies] = await Promise.all([
      this.dbService.db
        .select()
        .from(announcements)
        .orderBy(desc(announcements.pinned), desc(announcements.createdAt)),
      this.dbService.db.select().from(members),
      this.dbService.db.select().from(familyGroups),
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
        title,
        body: content,
        emoji: body.emoji?.trim() || '📢',
        pinned: user.isAdmin ? Boolean(body.pinned) : false,
        authorMemberId: user.memberId,
      })
      .returning();

    return created;
  }

  @Patch(':id')
  async update(
    @Param('id') id: string,
    @CurrentUser() user: AuthPayload,
    @Body() body: { title?: string; body?: string; emoji?: string; pinned?: boolean },
  ) {
    const [existing] = await this.dbService.db
      .select()
      .from(announcements)
      .where(eq(announcements.id, id));

    if (!existing) throw new NotFoundException('Aviso no encontrado');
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
    const [existing] = await this.dbService.db
      .select()
      .from(announcements)
      .where(eq(announcements.id, id));

    if (!existing) throw new NotFoundException('Aviso no encontrado');
    if (!user.isAdmin && existing.authorMemberId !== user.memberId) {
      throw new ForbiddenException('No tienes permiso para eliminar este aviso');
    }

    await this.dbService.db.delete(announcements).where(eq(announcements.id, id));
    return { deleted: true };
  }
}
