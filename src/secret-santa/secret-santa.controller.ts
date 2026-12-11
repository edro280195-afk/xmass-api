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
import { AdminGuard, AuthGuard, CurrentUser } from '../auth/auth.guard.js';
import { type AuthPayload, TokenService } from '../auth/token.service.js';
import { DatabaseService } from '../db/database.service.js';
import {
  eventConfig,
  familyGroups,
  members,
  secretSantaAssignments,
  wishlistItems,
} from '../db/schema.js';
import { findEvent } from '../event/find-event.js';
import { drawMessage } from '../notifications/messages.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { toWishView, WISH_COLUMNS } from '../wishlist/wish-view.js';
import { drawWithFewestSameHome, solveSecretSanta } from './draw.js';

type MemberRow = typeof members.$inferSelect;

/** Con dos personas cada quien sabría quién le regala: ya no es secreto. */
const MIN_PLAYERS = 3;

@Controller('secret-santa')
@UseGuards(AuthGuard)
export class SecretSantaController {
  constructor(
    private readonly dbService: DatabaseService,
    private readonly tokenService: TokenService,
    private readonly notifications: NotificationsService,
  ) {}

  @Get()
  async getStatus(@CurrentUser() user: AuthPayload) {
    const [event, people, families, wishes] = await Promise.all([
      findEvent(this.dbService, user.eventId),
      this.dbService.db
        .select()
        .from(members)
        .where(eq(members.eventId, user.eventId))
        .orderBy(asc(members.fullName)),
      this.dbService.db
        .select()
        .from(familyGroups)
        .where(eq(familyGroups.eventId, user.eventId)),
      this.dbService.db
        .select(WISH_COLUMNS)
        .from(wishlistItems)
        .where(eq(wishlistItems.eventId, user.eventId))
        .orderBy(asc(wishlistItems.createdAt)),
    ]);
    const assignments = people.length
      ? await this.dbService.db
          .select()
          .from(secretSantaAssignments)
          .where(
            inArray(
              secretSantaAssignments.giverMemberId,
              people.map((m) => m.id),
            ),
          )
      : [];
    const assignment = assignments.find((a) => a.giverMemberId === user.memberId);
    const opened = new Set(assignments.filter((a) => a.revealed).map((a) => a.giverMemberId));

    const familyMap = new Map(families.map((f) => [f.id, f]));
    const wishesOf = (memberId: string) =>
      wishes
        .filter((w) => w.memberId === memberId)
        .map((w) => toWishView(this.tokenService, w));

    const toPerson = (m: MemberRow) => {
      const family = familyMap.get(m.familyGroupId);
      const sameHome = m.familyGroupId === user.familyGroupId;
      return {
        id: m.id,
        fullName: m.fullName,
        familyGroupId: m.familyGroupId,
        familyName: family?.name ?? '',
        familyAlias: family?.alias ?? '',
        familyEmoji: family?.avatarEmoji ?? 'snowflake',
        familyColor: family?.accentColor ?? '#0284c7',
        wishCount: wishes.filter((w) => w.memberId === m.id).length,
        sameHome,
        // Solo se dice si ya abrió su regalo, nunca qué le salió.
        opened: opened.has(m.id),
        // Quien organiza confirma a cualquiera; los demás, a los de su casa.
        canManage: user.isAdmin || sameHome,
      };
    };

    const me = people.find((m) => m.id === user.memberId);
    const receiver = people.find((m) => m.id === assignment?.receiverMemberId);

    return {
      title: event.title,
      eventDate: event.eventDate,
      budget: Number(event.giftBudget ?? 350),
      locked: event.secretSantaLocked,
      myOptIn: Boolean(me?.secretSantaOptIn),
      myWishlist: wishesOf(user.memberId),
      participants: people.filter((m) => m.secretSantaOptIn).map(toPerson),
      others: people.filter((m) => !m.secretSantaOptIn).map(toPerson),
      myAssignment:
        assignment && receiver
          ? {
              revealed: assignment.revealed,
              receiver: toPerson(receiver),
              receiverWishlist: wishesOf(receiver.id),
            }
          : null,
    };
  }

  /** Confirmar o quitar a alguien; así se confirma a los peques o a la abuela. */
  @Patch('participants/:memberId')
  async setParticipation(
    @Param('memberId') memberId: string,
    @CurrentUser() user: AuthPayload,
    @Body() body: { optIn?: boolean },
  ) {
    if (typeof body.optIn !== 'boolean') {
      throw new BadRequestException('Indica si entra o no al sorteo');
    }
    const [member] = await this.dbService.db
      .select()
      .from(members)
      .where(and(eq(members.id, memberId), eq(members.eventId, user.eventId)));
    if (!member) throw new NotFoundException('Persona no encontrada');
    if (!user.isAdmin && member.familyGroupId !== user.familyGroupId) {
      throw new ForbiddenException('Solo puedes confirmar a gente de tu casa');
    }

    const event = await findEvent(this.dbService, user.eventId);
    if (event.secretSantaLocked) {
      throw new BadRequestException(
        'El sorteo ya se hizo. Quien organiza tendría que borrarlo para cambiar la lista.',
      );
    }

    await this.dbService.db
      .update(members)
      .set({ secretSantaOptIn: body.optIn })
      .where(eq(members.id, member.id));
    return { optIn: body.optIn };
  }

  @Post('reveal')
  async reveal(@CurrentUser() user: AuthPayload) {
    await this.dbService.db
      .update(secretSantaAssignments)
      .set({ revealed: true })
      .where(eq(secretSantaAssignments.giverMemberId, user.memberId));
    return { revealed: true };
  }

  /**
   * Para quien no usa celular: alguien de su misma casa ve a quién le toca
   * regalar y se lo cuenta. Ni quien organiza puede ver lo de otras casas.
   */
  @Post('reveal/:memberId')
  async revealForRelative(@Param('memberId') memberId: string, @CurrentUser() user: AuthPayload) {
    const [giver] = await this.dbService.db
      .select()
      .from(members)
      .where(and(eq(members.id, memberId), eq(members.eventId, user.eventId)));
    if (!giver) throw new NotFoundException('Persona no encontrada');
    if (giver.familyGroupId !== user.familyGroupId) {
      throw new ForbiddenException('Solo alguien de su casa puede ver a quién le toca');
    }

    const [assignment] = await this.dbService.db
      .select()
      .from(secretSantaAssignments)
      .where(eq(secretSantaAssignments.giverMemberId, giver.id));
    if (!assignment) throw new NotFoundException('Esa persona no entró al sorteo');

    const [receiver] = await this.dbService.db
      .select()
      .from(members)
      .where(
        and(eq(members.id, assignment.receiverMemberId), eq(members.eventId, user.eventId)),
      );
    if (!receiver) throw new NotFoundException('Persona no encontrada');

    const [[family], wishes] = await Promise.all([
      this.dbService.db
        .select()
        .from(familyGroups)
        .where(eq(familyGroups.id, receiver.familyGroupId)),
      this.dbService.db
        .select(WISH_COLUMNS)
        .from(wishlistItems)
        .where(eq(wishlistItems.memberId, receiver.id))
        .orderBy(asc(wishlistItems.createdAt)),
    ]);
    await this.dbService.db
      .update(secretSantaAssignments)
      .set({ revealed: true })
      .where(eq(secretSantaAssignments.id, assignment.id));

    return {
      receiver: {
        id: receiver.id,
        fullName: receiver.fullName,
        familyAlias: family?.alias ?? '',
        familyEmoji: family?.avatarEmoji ?? 'snowflake',
        familyColor: family?.accentColor ?? '#0284c7',
      },
      receiverWishlist: wishes.map((w) => toWishView(this.tokenService, w)),
    };
  }

  @Post('draw')
  @UseGuards(AdminGuard)
  async runDraw(@CurrentUser() user: AuthPayload) {
    const people = await this.dbService.db
      .select()
      .from(members)
      .where(eq(members.eventId, user.eventId));
    const participants = people
      .filter((m) => m.secretSantaOptIn)
      .map((m) => ({ id: m.id, familyGroupId: m.familyGroupId }));

    if (participants.length < MIN_PLAYERS) {
      throw new BadRequestException(
        `Se necesitan al menos ${MIN_PLAYERS} personas confirmadas para que sea secreto`,
      );
    }

    let strictFamilyAvoided = true;
    let pairs = solveSecretSanta(participants, true);
    if (!pairs) {
      strictFamilyAvoided = false;
      pairs = drawWithFewestSameHome(participants);
    }
    if (!pairs) {
      throw new BadRequestException('No se pudo hacer el sorteo con las personas confirmadas');
    }

    const rows = Array.from(pairs.entries()).map(([giverMemberId, receiverMemberId]) => ({
      giverMemberId,
      receiverMemberId,
      revealed: false,
    }));
    const everyone = people.map((m) => m.id);

    await this.dbService.db.transaction(async (tx) => {
      // Solo se borra el sorteo anterior de esta celebración.
      await tx
        .delete(secretSantaAssignments)
        .where(inArray(secretSantaAssignments.giverMemberId, everyone));
      await tx.insert(secretSantaAssignments).values(rows);
      await tx
        .update(eventConfig)
        .set({ secretSantaLocked: true, updatedAt: new Date() })
        .where(eq(eventConfig.id, user.eventId));
    });

    void this.notifications.announce(user.eventId, drawMessage(), user.memberId);

    return {
      drawn: true,
      participantsCount: rows.length,
      strictFamilyAvoided,
      note: strictFamilyAvoided
        ? '¡Sorteo listo! Nadie sacó a alguien de su misma casa.'
        : '¡Sorteo listo! Por cómo están las casas, al menos a una persona le tocó alguien de la suya.',
    };
  }

  @Delete('draw')
  @UseGuards(AdminGuard)
  async resetDraw(@CurrentUser() user: AuthPayload) {
    const people = await this.dbService.db
      .select({ id: members.id })
      .from(members)
      .where(eq(members.eventId, user.eventId));

    if (people.length > 0) {
      await this.dbService.db.delete(secretSantaAssignments).where(
        inArray(
          secretSantaAssignments.giverMemberId,
          people.map((m) => m.id),
        ),
      );
    }
    await this.dbService.db
      .update(eventConfig)
      .set({ secretSantaLocked: false, updatedAt: new Date() })
      .where(eq(eventConfig.id, user.eventId));
    return { reset: true };
  }
}
