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
import { and, asc, desc, eq, isNotNull } from 'drizzle-orm';
import { AuthGuard, CurrentUser } from '../auth/auth.guard.js';
import type { AuthPayload } from '../auth/token.service.js';
import { cleanText } from '../common/text.js';
import { DatabaseService } from '../db/database.service.js';
import { expenses, familyGroups, members, shoppingItems } from '../db/schema.js';
import { NotificationsService } from '../notifications/notifications.service.js';

const VALID_CATEGORIES = ['CENA', 'BEBIDAS', 'POSTRES', 'DESECHABLES', 'DECORACION', 'OTROS'];
const VALID_STATUSES = ['PENDING', 'CLAIMED', 'PURCHASED'];
const MAX_AT_ONCE = 40;

@Controller('shopping')
@UseGuards(AuthGuard)
export class ShoppingController {
  constructor(
    private readonly dbService: DatabaseService,
    private readonly notifications: NotificationsService,
  ) {}

  @Get()
  async list(@CurrentUser() user: AuthPayload) {
    const [items, allMembers, allFamilies, linkedExpenses] = await Promise.all([
      this.dbService.db
        .select()
        .from(shoppingItems)
        .where(eq(shoppingItems.eventId, user.eventId))
        .orderBy(asc(shoppingItems.createdAt)),
      this.dbService.db.select().from(members).where(eq(members.eventId, user.eventId)),
      this.dbService.db
        .select()
        .from(familyGroups)
        .where(eq(familyGroups.eventId, user.eventId)),
      this.dbService.db
        .select()
        .from(expenses)
        .where(and(eq(expenses.eventId, user.eventId), isNotNull(expenses.shoppingItemId)))
        .orderBy(desc(expenses.createdAt)),
    ]);

    const memberMap = new Map(allMembers.map((m) => [m.id, m]));
    const familyMap = new Map(allFamilies.map((f) => [f.id, f]));
    const expenseByItem = new Map<string, (typeof linkedExpenses)[number]>();
    for (const exp of linkedExpenses) {
      if (exp.shoppingItemId && !expenseByItem.has(exp.shoppingItemId)) {
        expenseByItem.set(exp.shoppingItemId, exp);
      }
    }

    return items.map((item) => {
      const claimedByMember = item.claimedByMemberId
        ? memberMap.get(item.claimedByMemberId)
        : null;
      const claimedByFamily = item.claimedByFamilyId
        ? familyMap.get(item.claimedByFamilyId)
        : null;
      const createdBy = item.createdByMemberId ? memberMap.get(item.createdByMemberId) : null;
      const linked = expenseByItem.get(item.id) ?? null;
      return {
        ...item,
        estimatedCost: item.estimatedCost ? Number(item.estimatedCost) : null,
        expenseId: linked?.id ?? null,
        actualCost: linked ? Number(linked.amount) : null,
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
        eventId: user.eventId,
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

    this.notifications.shoppingChanged(user, 'added', title);
    return created;
  }

  /** Varias cosas de un jalón: al escribirlas con comas o pegar una lista. */
  @Post('bulk')
  async createMany(
    @CurrentUser() user: AuthPayload,
    @Body() body: { items?: Array<{ title?: unknown; quantity?: unknown; category?: unknown }> },
  ) {
    const received = Array.isArray(body.items) ? body.items.slice(0, MAX_AT_ONCE) : [];
    const now = Date.now();
    const values = received.flatMap((item, index) => {
      const title = cleanText(item?.title, 80);
      if (!title) return [];
      const category = cleanText(item.category, 20);
      return [
        {
          eventId: user.eventId,
          title,
          category: VALID_CATEGORIES.includes(category) ? category : 'OTROS',
          quantity: cleanText(item.quantity, 40) || '1',
          createdByMemberId: user.memberId,
          // Un milisegundo de diferencia para que conserven el orden en que se escribieron.
          createdAt: new Date(now + index),
        },
      ];
    });
    if (values.length === 0) throw new BadRequestException('Escribe qué hace falta');

    await this.dbService.db.insert(shoppingItems).values(values);
    for (const { title } of values) {
      this.notifications.shoppingChanged(user, 'added', title);
    }
    return { added: values.length };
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
    const existing = await this.findItem(id, user.eventId);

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

    // Si alguien suelta un artículo que ya tenía gasto anotado, también se quita ese gasto.
    if (body.action === 'UNCLAIM') {
      await this.dbService.db
        .delete(expenses)
        .where(and(eq(expenses.eventId, user.eventId), eq(expenses.shoppingItemId, id)));
    }

    // Solo se avisa cuando de verdad cambió quién lo lleva.
    if (body.action === 'CLAIM_SELF' || body.action === 'CLAIM_FAMILY') {
      this.notifications.shoppingChanged(user, 'claimed', updated.title);
    } else if (body.action === 'UNCLAIM' && existing.status !== 'PENDING') {
      this.notifications.shoppingChanged(user, 'released', updated.title);
    } else if (body.action === 'MARK_PURCHASED' && existing.status !== 'PURCHASED') {
      this.notifications.shoppingChanged(user, 'bought', updated.title);
    }
    return updated;
  }

  @Delete(':id')
  async remove(@Param('id') id: string, @CurrentUser() user: AuthPayload) {
    const existing = await this.findItem(id, user.eventId);
    if (!user.isAdmin && existing.createdByMemberId !== user.memberId) {
      throw new ForbiddenException('Solo quien lo creó o el organizador puede eliminarlo');
    }

    await this.dbService.db.delete(shoppingItems).where(eq(shoppingItems.id, id));
    return { deleted: true };
  }

  /** Busca solo dentro de la celebración: lo de otra familia "no existe". */
  private async findItem(id: string, eventId: string) {
    const [item] = await this.dbService.db
      .select()
      .from(shoppingItems)
      .where(and(eq(shoppingItems.id, id), eq(shoppingItems.eventId, eventId)));
    if (!item) throw new NotFoundException('Artículo no encontrado');
    return item;
  }
}
