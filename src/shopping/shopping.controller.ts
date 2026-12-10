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
import { asc, eq } from 'drizzle-orm';
import { AuthGuard, CurrentUser } from '../auth/auth.guard.js';
import type { AuthPayload } from '../auth/token.service.js';
import { DatabaseService } from '../db/database.service.js';
import { familyGroups, members, shoppingItems } from '../db/schema.js';

const VALID_CATEGORIES = ['CENA', 'BEBIDAS', 'POSTRES', 'DESECHABLES', 'DECORACION', 'OTROS'];
const VALID_STATUSES = ['PENDING', 'CLAIMED', 'PURCHASED'];

@Controller('shopping')
@UseGuards(AuthGuard)
export class ShoppingController {
  constructor(private readonly dbService: DatabaseService) {}

  @Get()
  async list() {
    const [items, allMembers, allFamilies] = await Promise.all([
      this.dbService.db.select().from(shoppingItems).orderBy(asc(shoppingItems.createdAt)),
      this.dbService.db.select().from(members),
      this.dbService.db.select().from(familyGroups),
    ]);

    const memberMap = new Map(allMembers.map((m) => [m.id, m]));
    const familyMap = new Map(allFamilies.map((f) => [f.id, f]));

    return items.map((item) => {
      const claimedByMember = item.claimedByMemberId
        ? memberMap.get(item.claimedByMemberId)
        : null;
      const claimedByFamily = item.claimedByFamilyId
        ? familyMap.get(item.claimedByFamilyId)
        : null;
      const createdBy = item.createdByMemberId ? memberMap.get(item.createdByMemberId) : null;
      return {
        ...item,
        estimatedCost: item.estimatedCost ? Number(item.estimatedCost) : null,
        claimedByMemberName: claimedByMember?.fullName ?? null,
        claimedByFamilyName: claimedByFamily?.name ?? null,
        claimedByFamilyAlias: claimedByFamily?.alias ?? null,
        claimedByFamilyEmoji: claimedByFamily?.avatarEmoji ?? null,
        createdByName: createdBy?.fullName ?? null,
      };
    });
  }

  @Post()
  async create(
    @CurrentUser() user: AuthPayload,
    @Body()
    body: {
      title?: string;
      category?: string;
      quantity?: string;
      notes?: string;
      estimatedCost?: number | null;
      claimAs?: 'NONE' | 'SELF' | 'FAMILY';
    },
  ) {
    const title = body.title?.trim();
    if (!title) throw new BadRequestException('El nombre del artículo es obligatorio');

    const category = VALID_CATEGORIES.includes(body.category ?? '')
      ? body.category!
      : 'OTROS';

    const claimAs = body.claimAs ?? 'NONE';
    const status = claimAs === 'NONE' ? 'PENDING' : 'CLAIMED';

    const [created] = await this.dbService.db
      .insert(shoppingItems)
      .values({
        title,
        category,
        quantity: body.quantity?.trim() || '1',
        notes: body.notes?.trim() || '',
        status,
        estimatedCost:
          typeof body.estimatedCost === 'number' && body.estimatedCost >= 0
            ? body.estimatedCost.toFixed(2)
            : null,
        claimedByMemberId: claimAs === 'SELF' ? user.memberId : null,
        claimedByFamilyId: claimAs !== 'NONE' ? user.familyGroupId : null,
        createdByMemberId: user.memberId,
      })
      .returning();

    return created;
  }

  @Patch(':id')
  async update(
    @Param('id') id: string,
    @CurrentUser() user: AuthPayload,
    @Body()
    body: {
      title?: string;
      category?: string;
      quantity?: string;
      notes?: string;
      status?: string;
      estimatedCost?: number | null;
      action?: 'CLAIM_SELF' | 'CLAIM_FAMILY' | 'UNCLAIM' | 'MARK_PURCHASED';
    },
  ) {
    const [existing] = await this.dbService.db
      .select()
      .from(shoppingItems)
      .where(eq(shoppingItems.id, id));

    if (!existing) throw new NotFoundException('Artículo no encontrado');

    const updates: Partial<typeof shoppingItems.$inferInsert> = {};

    if (body.title?.trim()) updates.title = body.title.trim();
    if (body.category && VALID_CATEGORIES.includes(body.category)) {
      updates.category = body.category;
    }
    if (body.quantity !== undefined) updates.quantity = body.quantity.trim() || '1';
    if (body.notes !== undefined) updates.notes = body.notes.trim();
    if (body.estimatedCost !== undefined) {
      updates.estimatedCost =
        typeof body.estimatedCost === 'number' && body.estimatedCost >= 0
          ? body.estimatedCost.toFixed(2)
          : null;
    }
    if (body.status && VALID_STATUSES.includes(body.status)) {
      updates.status = body.status;
    }

    if (body.action === 'CLAIM_SELF') {
      updates.status = 'CLAIMED';
      updates.claimedByMemberId = user.memberId;
      updates.claimedByFamilyId = user.familyGroupId;
    } else if (body.action === 'CLAIM_FAMILY') {
      updates.status = 'CLAIMED';
      updates.claimedByMemberId = null;
      updates.claimedByFamilyId = user.familyGroupId;
    } else if (body.action === 'UNCLAIM') {
      updates.status = 'PENDING';
      updates.claimedByMemberId = null;
      updates.claimedByFamilyId = null;
    } else if (body.action === 'MARK_PURCHASED') {
      updates.status = 'PURCHASED';
      if (!existing.claimedByFamilyId) {
        updates.claimedByMemberId = user.memberId;
        updates.claimedByFamilyId = user.familyGroupId;
      }
    }

    const [updated] = await this.dbService.db
      .update(shoppingItems)
      .set(updates)
      .where(eq(shoppingItems.id, id))
      .returning();

    return updated;
  }

  @Delete(':id')
  async remove(@Param('id') id: string, @CurrentUser() user: AuthPayload) {
    const [existing] = await this.dbService.db
      .select()
      .from(shoppingItems)
      .where(eq(shoppingItems.id, id));

    if (!existing) throw new NotFoundException('Artículo no encontrado');
    if (!user.isAdmin && existing.createdByMemberId !== user.memberId) {
      throw new ForbiddenException('Solo quien lo creó o el organizador puede eliminarlo');
    }

    await this.dbService.db.delete(shoppingItems).where(eq(shoppingItems.id, id));
    return { deleted: true };
  }
}
