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
import { and, asc, desc, eq } from 'drizzle-orm';
import { AuthGuard, CurrentUser } from '../auth/auth.guard.js';
import type { AuthPayload } from '../auth/token.service.js';
import { DatabaseService } from '../db/database.service.js';
import { activities, expenses, familyGroups, members, shoppingItems } from '../db/schema.js';

interface Settlement {
  fromFamilyId: string;
  fromFamilyName: string;
  fromFamilyAlias: string;
  toFamilyId: string;
  toFamilyName: string;
  toFamilyAlias: string;
  amount: number;
}

@Controller('expenses')
@UseGuards(AuthGuard)
export class ExpensesController {
  constructor(private readonly dbService: DatabaseService) {}

  @Get()
  async listWithSummary(@CurrentUser() user: AuthPayload) {
    const [allExpenses, allFamilies, allMembers, purchasedShopping] = await Promise.all([
      this.dbService.db
        .select()
        .from(expenses)
        .where(eq(expenses.eventId, user.eventId))
        .orderBy(desc(expenses.createdAt)),
      this.dbService.db
        .select()
        .from(familyGroups)
        .where(eq(familyGroups.eventId, user.eventId)),
      this.dbService.db.select().from(members).where(eq(members.eventId, user.eventId)),
      this.dbService.db
        .select()
        .from(shoppingItems)
        .where(and(eq(shoppingItems.eventId, user.eventId), eq(shoppingItems.status, 'PURCHASED')))
        .orderBy(asc(shoppingItems.createdAt)),
    ]);

    const memberMap = new Map(allMembers.map((m) => [m.id, m]));
    const familyMap = new Map(allFamilies.map((f) => [f.id, f]));
    const pricedShoppingIds = new Set(
      allExpenses.map((e) => e.shoppingItemId).filter((id): id is string => Boolean(id)),
    );
    const unpricedItems = purchasedShopping
      .filter((item) => !pricedShoppingIds.has(item.id))
      .map((item) => {
        const claimedMember = item.claimedByMemberId ? memberMap.get(item.claimedByMemberId) : null;
        const claimedFamily = item.claimedByFamilyId ? familyMap.get(item.claimedByFamilyId) : null;
        return {
          id: item.id,
          title: item.title,
          quantity: item.quantity,
          claimedByMemberId: item.claimedByMemberId,
          claimedByFamilyId: item.claimedByFamilyId,
          claimedByMemberName: claimedMember?.fullName ?? null,
          claimedByFamilyAlias: claimedFamily?.alias ?? null,
          claimedByFamilyEmoji: claimedFamily?.avatarEmoji ?? null,
        };
      });

    const totalSpent = allExpenses.reduce((sum, e) => sum + Number(e.amount), 0);
    const allAdults = allMembers.filter((m) => m.isAdult);
    const confirmedAdults = allAdults.filter((m) => m.rsvpStatus === 'CONFIRMED');
    // Divide among confirmed adults (or fallback to all adults if nobody confirmed yet)
    const divisorAdults = confirmedAdults.length > 0 ? confirmedAdults : allAdults;
    const sharePerAdult = divisorAdults.length > 0 ? totalSpent / divisorAdults.length : 0;

    const paidByFamilyMap = new Map<string, number>();
    for (const exp of allExpenses) {
      const fid =
        exp.paidByFamilyId ??
        (exp.paidByMemberId ? memberMap.get(exp.paidByMemberId)?.familyGroupId : null);
      if (fid) {
        paidByFamilyMap.set(fid, (paidByFamilyMap.get(fid) ?? 0) + Number(exp.amount));
      }
    }

    const familyBalances = allFamilies.map((fam) => {
      const famAdults = divisorAdults.filter((m) => m.familyGroupId === fam.id).length;
      const expectedShare = famAdults * sharePerAdult;
      const totalPaid = paidByFamilyMap.get(fam.id) ?? 0;
      const balance = totalPaid - expectedShare; // + receives money, - owes money
      return {
        familyId: fam.id,
        familyName: fam.name,
        alias: fam.alias,
        avatarEmoji: fam.avatarEmoji,
        accentColor: fam.accentColor,
        adultsCount: famAdults,
        expectedShare: Number(expectedShare.toFixed(2)),
        totalPaid: Number(totalPaid.toFixed(2)),
        balance: Number(balance.toFixed(2)),
      };
    });

    // Greedy settlement suggestion
    const debtors = familyBalances
      .filter((b) => b.balance < -0.01)
      .map((b) => ({ ...b, remaining: Math.abs(b.balance) }))
      .sort((a, b) => b.remaining - a.remaining);

    const creditors = familyBalances
      .filter((b) => b.balance > 0.01)
      .map((b) => ({ ...b, remaining: b.balance }))
      .sort((a, b) => b.remaining - a.remaining);

    const settlements: Settlement[] = [];
    let i = 0;
    let j = 0;
    while (i < debtors.length && j < creditors.length) {
      const transfer = Math.min(debtors[i].remaining, creditors[j].remaining);
      if (transfer > 0.01) {
        settlements.push({
          fromFamilyId: debtors[i].familyId,
          fromFamilyName: debtors[i].familyName,
          fromFamilyAlias: debtors[i].alias,
          toFamilyId: creditors[j].familyId,
          toFamilyName: creditors[j].familyName,
          toFamilyAlias: creditors[j].alias,
          amount: Number(transfer.toFixed(2)),
        });
      }
      debtors[i].remaining -= transfer;
      creditors[j].remaining -= transfer;
      if (debtors[i].remaining <= 0.01) i++;
      if (creditors[j].remaining <= 0.01) j++;
    }

    return {
      expenses: allExpenses.map((e) => {
        const payer = e.paidByMemberId ? memberMap.get(e.paidByMemberId) : null;
        const family = e.paidByFamilyId ? familyMap.get(e.paidByFamilyId) : null;
        return {
          ...e,
          amount: Number(e.amount),
          paidByMemberName: payer?.fullName ?? null,
          paidByFamilyName: family?.name ?? null,
          paidByFamilyAlias: family?.alias ?? null,
          paidByFamilyEmoji: family?.avatarEmoji ?? null,
        };
      }),
      unpricedItems,
      summary: {
        totalSpent: Number(totalSpent.toFixed(2)),
        confirmedAdultsCount: confirmedAdults.length,
        totalAdultsCount: allAdults.length,
        usingConfirmedOnly: confirmedAdults.length > 0,
        sharePerAdult: Number(sharePerAdult.toFixed(2)),
        familyBalances,
        settlements,
      },
    };
  }

  @Post()
  async create(
    @CurrentUser() user: AuthPayload,
    @Body()
    body: {
      description?: string;
      amount?: number;
      paidByMemberId?: string | null;
      paidByFamilyId?: string | null;
      shoppingItemId?: string | null;
      activityId?: string | null;
      notes?: string;
    },
  ) {
    const description = body.description?.trim();
    const amount = Number(body.amount);
    if (!description) throw new BadRequestException('La descripción del gasto es obligatoria');
    if (Number.isNaN(amount) || amount <= 0) {
      throw new BadRequestException('Ingresa un monto mayor a 0');
    }

    const paidByMemberId =
      body.paidByMemberId !== undefined ? body.paidByMemberId || null : user.memberId;
    let paidByFamilyId = body.paidByFamilyId || user.familyGroupId;

    if (paidByMemberId) {
      const [payer] = await this.dbService.db
        .select()
        .from(members)
        .where(and(eq(members.id, paidByMemberId), eq(members.eventId, user.eventId)));
      if (!payer) throw new BadRequestException('Esa persona no está en la celebración');
      if (body.paidByMemberId && !body.paidByFamilyId) paidByFamilyId = payer.familyGroupId;
    }
    await this.assertBelongs(user.eventId, paidByFamilyId, body.shoppingItemId, body.activityId);

    // Solo el organizador puede anotar gastos a nombre de otra familia.
    if (!user.isAdmin && paidByFamilyId !== user.familyGroupId) {
      throw new ForbiddenException('Solo puedes anotar gastos de tu propia familia');
    }

    // Si el gasto viene de un artículo de la lista, se actualiza si ya existía (evita duplicados)
    // y se marca el artículo como comprado automáticamente.
    if (body.shoppingItemId) {
      const [existingForItem] = await this.dbService.db
        .select()
        .from(expenses)
        .where(
          and(
            eq(expenses.eventId, user.eventId),
            eq(expenses.shoppingItemId, body.shoppingItemId),
          ),
        );

      const [shoppingItem] = await this.dbService.db
        .select()
        .from(shoppingItems)
        .where(
          and(eq(shoppingItems.id, body.shoppingItemId), eq(shoppingItems.eventId, user.eventId)),
        );

      if (shoppingItem && shoppingItem.status !== 'PURCHASED') {
        await this.dbService.db
          .update(shoppingItems)
          .set({
            status: 'PURCHASED',
            ...(shoppingItem.claimedByFamilyId
              ? {}
              : { claimedByMemberId: paidByMemberId, claimedByFamilyId: paidByFamilyId }),
          })
          .where(eq(shoppingItems.id, shoppingItem.id));
      }

      if (existingForItem) {
        if (!user.isAdmin && existingForItem.paidByFamilyId !== user.familyGroupId) {
          throw new ForbiddenException('Solo tu familia o el organizador pueden editar este gasto');
        }
        const [updated] = await this.dbService.db
          .update(expenses)
          .set({
            description,
            amount: amount.toFixed(2),
            notes: body.notes?.trim() ?? existingForItem.notes,
          })
          .where(eq(expenses.id, existingForItem.id))
          .returning();
        return { ...updated, amount: Number(updated.amount) };
      }
    }

    const [created] = await this.dbService.db
      .insert(expenses)
      .values({
        eventId: user.eventId,
        description,
        amount: amount.toFixed(2),
        paidByMemberId,
        paidByFamilyId,
        shoppingItemId: body.shoppingItemId || null,
        activityId: body.activityId || null,
        notes: body.notes?.trim() || '',
      })
      .returning();

    return { ...created, amount: Number(created.amount) };
  }

  @Patch(':id')
  async update(
    @Param('id') id: string,
    @CurrentUser() user: AuthPayload,
    @Body() body: { description?: string; amount?: number; notes?: string },
  ) {
    const existing = await this.findExpense(id, user.eventId);
    if (!user.isAdmin && existing.paidByFamilyId !== user.familyGroupId) {
      throw new ForbiddenException('Solo tu familia o el organizador pueden editar este gasto');
    }

    const updates: Partial<typeof expenses.$inferInsert> = {};
    if (body.description?.trim()) updates.description = body.description.trim();
    if (body.amount !== undefined) {
      const num = Number(body.amount);
      if (Number.isNaN(num) || num <= 0) {
        throw new BadRequestException('Monto inválido');
      }
      updates.amount = num.toFixed(2);
    }
    if (body.notes !== undefined) updates.notes = body.notes.trim();

    const [updated] = await this.dbService.db
      .update(expenses)
      .set(updates)
      .where(eq(expenses.id, id))
      .returning();

    return { ...updated, amount: Number(updated.amount) };
  }

  @Delete(':id')
  async remove(@Param('id') id: string, @CurrentUser() user: AuthPayload) {
    const existing = await this.findExpense(id, user.eventId);
    if (!user.isAdmin && existing.paidByFamilyId !== user.familyGroupId) {
      throw new ForbiddenException('Solo tu familia o el organizador pueden eliminar este gasto');
    }

    await this.dbService.db.delete(expenses).where(eq(expenses.id, id));
    return { deleted: true };
  }

  /** Busca solo dentro de la celebración: lo de otra familia "no existe". */
  private async findExpense(id: string, eventId: string) {
    const [expense] = await this.dbService.db
      .select()
      .from(expenses)
      .where(and(eq(expenses.id, id), eq(expenses.eventId, eventId)));
    if (!expense) throw new NotFoundException('Gasto no encontrado');
    return expense;
  }

  /** Un gasto no puede apuntar a cosas de otra celebración. */
  private async assertBelongs(
    eventId: string,
    familyId: string,
    shoppingItemId?: string | null,
    activityId?: string | null,
  ): Promise<void> {
    const [family] = await this.dbService.db
      .select({ id: familyGroups.id })
      .from(familyGroups)
      .where(and(eq(familyGroups.id, familyId), eq(familyGroups.eventId, eventId)));
    if (!family) throw new BadRequestException('Esa familia no está en la celebración');

    if (shoppingItemId) {
      const [item] = await this.dbService.db
        .select({ id: shoppingItems.id })
        .from(shoppingItems)
        .where(and(eq(shoppingItems.id, shoppingItemId), eq(shoppingItems.eventId, eventId)));
      if (!item) throw new BadRequestException('Ese artículo ya no está en la lista');
    }
    if (activityId) {
      const [activity] = await this.dbService.db
        .select({ id: activities.id })
        .from(activities)
        .where(and(eq(activities.id, activityId), eq(activities.eventId, eventId)));
      if (!activity) throw new BadRequestException('Ese juego ya no está en la lista');
    }
  }
}
