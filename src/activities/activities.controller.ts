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
import { and, asc, eq, inArray } from 'drizzle-orm';
import { AuthGuard, CurrentUser } from '../auth/auth.guard.js';
import type { AuthPayload } from '../auth/token.service.js';
import { DatabaseService } from '../db/database.service.js';
import {
  activities,
  activityRequirements,
  activityVotes,
  familyGroups,
  members,
} from '../db/schema.js';

@Controller('activities')
@UseGuards(AuthGuard)
export class ActivitiesController {
  constructor(private readonly dbService: DatabaseService) {}

  @Get()
  async list(@CurrentUser() user: AuthPayload) {
    const [allActivities, allMembers, allFamilies] = await Promise.all([
      this.dbService.db
        .select()
        .from(activities)
        .where(eq(activities.eventId, user.eventId))
        .orderBy(asc(activities.createdAt)),
      this.dbService.db.select().from(members).where(eq(members.eventId, user.eventId)),
      this.dbService.db
        .select()
        .from(familyGroups)
        .where(eq(familyGroups.eventId, user.eventId)),
    ]);
    const ids = allActivities.map((a) => a.id);
    const [allReqs, allVotes] = await Promise.all([
      this.dbService.db
        .select()
        .from(activityRequirements)
        .where(inArray(activityRequirements.activityId, ids))
        .orderBy(asc(activityRequirements.createdAt)),
      this.dbService.db.select().from(activityVotes).where(inArray(activityVotes.activityId, ids)),
    ]);

    const memberMap = new Map(allMembers.map((m) => [m.id, m]));
    const familyMap = new Map(allFamilies.map((f) => [f.id, f]));

    return allActivities.map((act) => {
      const votes = allVotes.filter((v) => v.activityId === act.id);
      const reqs = allReqs
        .filter((r) => r.activityId === act.id)
        .map((r) => {
          const m = r.assignedMemberId ? memberMap.get(r.assignedMemberId) : null;
          const f = r.assignedFamilyId ? familyMap.get(r.assignedFamilyId) : null;
          return {
            ...r,
            assignedMemberName: m?.fullName ?? null,
            assignedFamilyName: f?.name ?? null,
            assignedFamilyAlias: f?.alias ?? null,
          };
        });
      const creator = act.createdByMemberId ? memberMap.get(act.createdByMemberId) : null;

      return {
        ...act,
        createdByName: creator?.fullName ?? 'Familia',
        votesCount: votes.length,
        hasVoted: votes.some((v) => v.memberId === user.memberId),
        requirements: reqs,
      };
    });
  }

  @Post()
  async create(
    @CurrentUser() user: AuthPayload,
    @Body()
    body: {
      title?: string;
      description?: string;
      scheduledTime?: string;
      emoji?: string;
      requirements?: Array<{ itemName: string; quantity?: string }>;
    },
  ) {
    const title = body.title?.trim();
    if (!title) throw new BadRequestException('El nombre de la actividad es obligatorio');

    const [created] = await this.dbService.db
      .insert(activities)
      .values({
        eventId: user.eventId,
        title,
        description: body.description?.trim() || '',
        scheduledTime: body.scheduledTime?.trim() || '',
        emoji: body.emoji?.trim() || '',
        createdByMemberId: user.memberId,
      })
      .returning();

    const createdReqs = [];
    if (Array.isArray(body.requirements)) {
      for (const req of body.requirements) {
        const itemName = req.itemName?.trim();
        if (!itemName) continue;
        const [r] = await this.dbService.db
          .insert(activityRequirements)
          .values({
            activityId: created.id,
            itemName,
            quantity: req.quantity?.trim() || '1',
          })
          .returning();
        createdReqs.push(r);
      }
    }

    return { ...created, requirements: createdReqs };
  }

  @Patch(':id')
  async update(
    @Param('id') id: string,
    @CurrentUser() user: AuthPayload,
    @Body()
    body: { title?: string; description?: string; scheduledTime?: string; emoji?: string },
  ) {
    const existing = await this.findActivity(id, user.eventId);
    if (!user.isAdmin && existing.createdByMemberId !== user.memberId) {
      throw new ForbiddenException('No tienes permiso para editar esta actividad');
    }

    const updates: Partial<typeof activities.$inferInsert> = {};
    if (body.title?.trim()) updates.title = body.title.trim();
    if (body.description !== undefined) updates.description = body.description.trim();
    if (body.scheduledTime !== undefined) updates.scheduledTime = body.scheduledTime.trim();
    if (body.emoji?.trim()) updates.emoji = body.emoji.trim();

    const [updated] = await this.dbService.db
      .update(activities)
      .set(updates)
      .where(eq(activities.id, id))
      .returning();

    return updated;
  }

  @Delete(':id')
  async remove(@Param('id') id: string, @CurrentUser() user: AuthPayload) {
    const existing = await this.findActivity(id, user.eventId);
    if (!user.isAdmin && existing.createdByMemberId !== user.memberId) {
      throw new ForbiddenException('Solo quien la propuso o el organizador puede eliminarla');
    }

    await this.dbService.db.delete(activities).where(eq(activities.id, id));
    return { deleted: true };
  }

  @Post(':id/vote')
  async toggleVote(@Param('id') activityId: string, @CurrentUser() user: AuthPayload) {
    await this.findActivity(activityId, user.eventId);
    const existing = await this.dbService.db
      .select()
      .from(activityVotes)
      .where(
        and(eq(activityVotes.activityId, activityId), eq(activityVotes.memberId, user.memberId)),
      );

    if (existing.length > 0) {
      await this.dbService.db
        .delete(activityVotes)
        .where(eq(activityVotes.id, existing[0].id));
      return { voted: false };
    }

    await this.dbService.db.insert(activityVotes).values({
      activityId,
      memberId: user.memberId,
    });
    return { voted: true };
  }

  @Post(':id/requirements')
  async addRequirement(
    @Param('id') activityId: string,
    @CurrentUser() user: AuthPayload,
    @Body() body: { itemName?: string; quantity?: string },
  ) {
    const itemName = body.itemName?.trim();
    if (!itemName) throw new BadRequestException('Escribe qué material se necesita');
    await this.findActivity(activityId, user.eventId);

    const [created] = await this.dbService.db
      .insert(activityRequirements)
      .values({
        activityId,
        itemName,
        quantity: body.quantity?.trim() || '1',
      })
      .returning();

    return created;
  }

  @Patch('requirements/:reqId')
  async updateRequirement(
    @Param('reqId') reqId: string,
    @CurrentUser() user: AuthPayload,
    @Body()
    body: {
      itemName?: string;
      quantity?: string;
      action?: 'CLAIM_SELF' | 'CLAIM_FAMILY' | 'UNCLAIM' | 'MARK_READY';
    },
  ) {
    const existing = await this.findRequirement(reqId, user.eventId);

    const updates: Partial<typeof activityRequirements.$inferInsert> = {};
    if (body.itemName?.trim()) updates.itemName = body.itemName.trim();
    if (body.quantity !== undefined) updates.quantity = body.quantity.trim() || '1';

    if (body.action === 'CLAIM_SELF') {
      updates.status = 'CLAIMED';
      updates.assignedMemberId = user.memberId;
      updates.assignedFamilyId = user.familyGroupId;
    } else if (body.action === 'CLAIM_FAMILY') {
      updates.status = 'CLAIMED';
      updates.assignedMemberId = null;
      updates.assignedFamilyId = user.familyGroupId;
    } else if (body.action === 'UNCLAIM') {
      updates.status = 'PENDING';
      updates.assignedMemberId = null;
      updates.assignedFamilyId = null;
    } else if (body.action === 'MARK_READY') {
      updates.status = 'READY';
      if (!existing.assignedFamilyId) {
        updates.assignedMemberId = user.memberId;
        updates.assignedFamilyId = user.familyGroupId;
      }
    }

    const [updated] = await this.dbService.db
      .update(activityRequirements)
      .set(updates)
      .where(eq(activityRequirements.id, reqId))
      .returning();

    return updated;
  }

  @Delete('requirements/:reqId')
  async deleteRequirement(@Param('reqId') reqId: string, @CurrentUser() user: AuthPayload) {
    await this.findRequirement(reqId, user.eventId);
    await this.dbService.db
      .delete(activityRequirements)
      .where(eq(activityRequirements.id, reqId));
    return { deleted: true };
  }

  /** Busca solo dentro de la celebración: lo de otra familia "no existe". */
  private async findActivity(id: string, eventId: string) {
    const [activity] = await this.dbService.db
      .select()
      .from(activities)
      .where(and(eq(activities.id, id), eq(activities.eventId, eventId)));
    if (!activity) throw new NotFoundException('Actividad no encontrada');
    return activity;
  }

  private async findRequirement(id: string, eventId: string) {
    const [requirement] = await this.dbService.db
      .select()
      .from(activityRequirements)
      .where(eq(activityRequirements.id, id));
    if (!requirement) throw new NotFoundException('Material no encontrado');
    await this.findActivity(requirement.activityId, eventId);
    return requirement;
  }
}
