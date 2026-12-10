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
import { expenses, familyGroups, members } from '../db/schema.js';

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
  async listWithSummary() {
    const [allExpenses, allFamilies, allMembers] = await Promise.all([
      this.dbService.db.select().from(expenses).orderBy(desc(expenses.createdAt)),
      this.dbService.db.select().from(familyGroups),
      this.dbService.db.select().from(members),
    ]);

    const memberMap = new Map(allMembers.map((m) => [m.id, m]));
    const familyMap = new Map(allFamilies.map((f) => [f.id, f]));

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
      paidByMemberId?: string;
      paidByFamilyId?: string;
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

    const paidByMemberId = body.paidByMemberId || user.memberId;
    let paidByFamilyId = body.paidByFamilyId || user.familyGroupId;

    if (body.paidByMemberId && !body.paidByFamilyId) {
      const [m] = await this.dbService.db
        .select()
        .from(members)
        .where(eq(members.id, body.paidByMemberId));
      if (m) paidByFamilyId = m.familyGroupId;
    }

    // Solo el organizador puede anotar gastos a nombre de otra familia.
    if (!user.isAdmin && paidByFamilyId !== user.familyGroupId) {
      throw new ForbiddenException('Solo puedes anotar gastos de tu propia familia');
    }

    const [created] = await this.dbService.db
      .insert(expenses)
      .values({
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
    const [existing] = await this.dbService.db.select().from(expenses).where(eq(expenses.id, id));
    if (!existing) throw new NotFoundException('Gasto no encontrado');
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
    const [existing] = await this.dbService.db.select().from(expenses).where(eq(expenses.id, id));
    if (!existing) throw new NotFoundException('Gasto no encontrado');
    if (!user.isAdmin && existing.paidByFamilyId !== user.familyGroupId) {
      throw new ForbiddenException('Solo tu familia o el organizador pueden eliminar este gasto');
    }

    await this.dbService.db.delete(expenses).where(eq(expenses.id, id));
    return { deleted: true };
  }
}
