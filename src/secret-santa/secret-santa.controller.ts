import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { asc, eq } from 'drizzle-orm';
import { AdminGuard, AuthGuard, CurrentUser } from '../auth/auth.guard.js';
import type { AuthPayload } from '../auth/token.service.js';
import { DatabaseService } from '../db/database.service.js';
import { eventConfig, familyGroups, members, secretSantaAssignments } from '../db/schema.js';

interface Participant {
  id: string;
  familyGroupId: string;
}

function solveSecretSanta(
  participants: Participant[],
  avoidSameFamily: boolean,
): Map<string, string> | null {
  const n = participants.length;
  if (n < 2) return null;

  // Randomized backtracking search for a valid derangement
  const givers = [...participants].sort(() => Math.random() - 0.5);
  const receivers = [...participants].sort(() => Math.random() - 0.5);
  const used = new Set<string>();
  const result = new Map<string, string>();
  let steps = 0;
  const maxSteps = 50000;

  function backtrack(idx: number): boolean {
    if (steps++ > maxSteps) return false;
    if (idx === n) return true;

    const giver = givers[idx];
    const candidates = receivers
      .filter((r) => {
        if (used.has(r.id)) return false;
        if (r.id === giver.id) return false;
        if (avoidSameFamily && r.familyGroupId === giver.familyGroupId) return false;
        return true;
      })
      .sort(() => Math.random() - 0.5);

    for (const candidate of candidates) {
      used.add(candidate.id);
      result.set(giver.id, candidate.id);
      if (backtrack(idx + 1)) return true;
      used.delete(candidate.id);
      result.delete(giver.id);
    }
    return false;
  }

  return backtrack(0) ? result : null;
}

@Controller('secret-santa')
@UseGuards(AuthGuard)
export class SecretSantaController {
  constructor(private readonly dbService: DatabaseService) {}

  @Get()
  async getStatus(@CurrentUser() user: AuthPayload) {
    const [[config], allMembers, allFamilies, myAssignments] = await Promise.all([
      this.dbService.db.select().from(eventConfig).where(eq(eventConfig.id, 'navidad-2026')),
      this.dbService.db.select().from(members).orderBy(asc(members.fullName)),
      this.dbService.db.select().from(familyGroups),
      this.dbService.db
        .select()
        .from(secretSantaAssignments)
        .where(eq(secretSantaAssignments.giverMemberId, user.memberId)),
    ]);

    const familyMap = new Map(allFamilies.map((f) => [f.id, f]));
    const memberMap = new Map(allMembers.map((m) => [m.id, m]));
    const me = memberMap.get(user.memberId);

    const participants = allMembers
      .filter((m) => m.secretSantaOptIn)
      .map((m) => {
        const fam = familyMap.get(m.familyGroupId);
        return {
          id: m.id,
          fullName: m.fullName,
          familyName: fam?.name ?? '',
          familyAlias: fam?.alias ?? '',
          familyEmoji: fam?.avatarEmoji ?? '🎄',
          wishlist: m.wishlist ?? [],
        };
      });

    let myAssignment = null;
    if (myAssignments.length > 0) {
      const a = myAssignments[0];
      const receiver = memberMap.get(a.receiverMemberId);
      const receiverFam = receiver ? familyMap.get(receiver.familyGroupId) : null;
      if (receiver) {
        myAssignment = {
          revealed: a.revealed,
          receiverId: receiver.id,
          receiverName: receiver.fullName,
          receiverFamilyName: receiverFam?.name ?? '',
          receiverFamilyAlias: receiverFam?.alias ?? '',
          receiverFamilyEmoji: receiverFam?.avatarEmoji ?? '🎁',
          receiverWishlist: receiver.wishlist ?? [],
        };
      }
    }

    return {
      budget: Number(config?.giftBudget ?? 350),
      locked: Boolean(config?.secretSantaLocked),
      myOptIn: Boolean(me?.secretSantaOptIn),
      myWishlist: me?.wishlist ?? [],
      participants,
      myAssignment,
    };
  }

  @Patch('me')
  async updateMyPreferences(
    @CurrentUser() user: AuthPayload,
    @Body() body: { optIn?: boolean; wishlist?: string[] },
  ) {
    const [config] = await this.dbService.db
      .select()
      .from(eventConfig)
      .where(eq(eventConfig.id, 'navidad-2026'));

    const updates: Partial<typeof members.$inferInsert> = {};
    if (typeof body.optIn === 'boolean') {
      if (config?.secretSantaLocked) {
        throw new BadRequestException(
          'El sorteo ya se realizó; el organizador tendría que reiniciarlo para cambiar inscritos.',
        );
      }
      updates.secretSantaOptIn = body.optIn;
    }

    if (Array.isArray(body.wishlist)) {
      updates.wishlist = body.wishlist
        .map((w) => String(w).trim())
        .filter((w) => w.length > 0)
        .slice(0, 6);
    }

    const [updated] = await this.dbService.db
      .update(members)
      .set(updates)
      .where(eq(members.id, user.memberId))
      .returning();

    return {
      secretSantaOptIn: updated.secretSantaOptIn,
      wishlist: updated.wishlist,
    };
  }

  @Post('reveal')
  async reveal(@CurrentUser() user: AuthPayload) {
    await this.dbService.db
      .update(secretSantaAssignments)
      .set({ revealed: true })
      .where(eq(secretSantaAssignments.giverMemberId, user.memberId));
    return { revealed: true };
  }

  @Post('draw')
  @UseGuards(AdminGuard)
  async runDraw() {
    const optedIn = await this.dbService.db
      .select()
      .from(members)
      .where(eq(members.secretSantaOptIn, true));

    if (optedIn.length < 2) {
      throw new BadRequestException(
        'Se necesitan al menos 2 personas inscritas para realizar el sorteo',
      );
    }

    let strictFamilyAvoided = true;
    let pairs = solveSecretSanta(
      optedIn.map((m) => ({ id: m.id, familyGroupId: m.familyGroupId })),
      true,
    );

    if (!pairs) {
      strictFamilyAvoided = false;
      pairs = solveSecretSanta(
        optedIn.map((m) => ({ id: m.id, familyGroupId: m.familyGroupId })),
        false,
      );
    }

    if (!pairs) {
      throw new BadRequestException('No se pudo generar un sorteo válido con los inscritos actuales');
    }

    await this.dbService.db.delete(secretSantaAssignments);
    const rows = Array.from(pairs.entries()).map(([giverMemberId, receiverMemberId]) => ({
      giverMemberId,
      receiverMemberId,
      revealed: false,
    }));
    await this.dbService.db.insert(secretSantaAssignments).values(rows);

    await this.dbService.db
      .update(eventConfig)
      .set({ secretSantaLocked: true, updatedAt: new Date() })
      .where(eq(eventConfig.id, 'navidad-2026'));

    return {
      drawn: true,
      participantsCount: rows.length,
      strictFamilyAvoided,
      note: strictFamilyAvoided
        ? '¡Sorteo listo! Nadie sacó a alguien de su misma familia.'
        : '¡Sorteo listo! Por la distribución de familias, al menos una pareja quedó dentro de la misma familia.',
    };
  }

  @Delete('draw')
  @UseGuards(AdminGuard)
  async resetDraw() {
    await this.dbService.db.delete(secretSantaAssignments);
    await this.dbService.db
      .update(eventConfig)
      .set({ secretSantaLocked: false, updatedAt: new Date() })
      .where(eq(eventConfig.id, 'navidad-2026'));
    return { reset: true };
  }
}
