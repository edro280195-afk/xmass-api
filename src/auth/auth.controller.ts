import crypto from 'node:crypto';
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  NotFoundException,
  Patch,
  Post,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { and, asc, eq } from 'drizzle-orm';
import { cleanText } from '../common/text.js';
import { DatabaseService } from '../db/database.service.js';
import { eventConfig, familyGroups, members } from '../db/schema.js';
import { type FamilyFormBody, insertFamily, parseFamilyForm } from '../families/family-form.js';
import { AuthGuard, CurrentUser } from './auth.guard.js';
import { generateInviteCode } from './invite-code.js';
import { InviteService } from './invite.service.js';
import { RateLimitService } from './rate-limit.service.js';
import { type AuthPayload, TokenService } from './token.service.js';
import { CurrentVisitor, type Visitor } from './visitor.js';

const MAX_PIN_FAILURES_PER_FAMILY = 6;
const MAX_PIN_FAILURES_PER_CLIENT = 30;
const MAX_FAMILIES_PER_EVENT = 40;
// Frenos contra abusos, cada diez minutos. "Client" es cada celular o casa;
// "origin" es la puerta de entrada, y por la de la web pasan muchas familias.
// Son holgados porque las compañías de celular reparten una IP entre varias casas.
const MAX_PIN_FAILURES_PER_ORIGIN = 300;
const MAX_NEW_EVENTS_PER_CLIENT = 20;
const MAX_NEW_EVENTS_PER_ORIGIN = 150;
const MAX_NEW_EVENTS_OVERALL = 600;

const DEFAULT_EVENT_DATE = '2026-12-24T20:00:00-06:00';

type MemberRow = typeof members.$inferSelect;
type FamilyRow = typeof familyGroups.$inferSelect;

@Controller('auth')
export class AuthController {
  constructor(
    private readonly dbService: DatabaseService,
    private readonly tokenService: TokenService,
    private readonly inviteService: InviteService,
    private readonly rateLimit: RateLimitService,
  ) {}

  /**
   * Una familia nueva crea su propia Navidad. Quien la crea queda como
   * organizador y recibe el código para invitar a los demás.
   */
  @Post('create-event')
  async createEvent(
    @Body() body: FamilyFormBody & { title?: string; eventDate?: string },
    @CurrentVisitor() visitor: Visitor,
  ) {
    const form = parseFamilyForm(body);
    const title = cleanText(body.title, 60) || 'Navidad en familia';
    const eventDate = new Date(body.eventDate || DEFAULT_EVENT_DATE);
    if (Number.isNaN(eventDate.getTime())) {
      throw new BadRequestException('Revisa la fecha de la celebración');
    }

    this.rateLimit.consume(`new-event:${visitor.client}`, MAX_NEW_EVENTS_PER_CLIENT);
    this.rateLimit.consume(`new-event-origin:${visitor.origin}`, MAX_NEW_EVENTS_PER_ORIGIN);
    this.rateLimit.consume('new-event:all', MAX_NEW_EVENTS_OVERALL);

    const eventId = crypto.randomUUID();
    const inviteCode = generateInviteCode();

    // Todo o nada: no queremos celebraciones a medias sin nadie dentro.
    const { family, member } = await this.dbService.db.transaction(async (tx) => {
      await tx.insert(eventConfig).values({ id: eventId, title, eventDate, inviteCode });
      return insertFamily(tx, eventId, form, true);
    });

    return { ...this.buildSession(member, family, true), inviteCode };
  }

  /** Lista para la pantalla de acceso. Solo con el código de invitación. */
  @Get('families')
  async listFamiliesForLogin(
    @Headers('x-invite-code') inviteCode: string | undefined,
    @CurrentVisitor() visitor: Visitor,
  ) {
    const event = await this.inviteService.resolve(inviteCode, visitor);

    const [families, people] = await Promise.all([
      this.dbService.db
        .select()
        .from(familyGroups)
        .where(eq(familyGroups.eventId, event.id))
        .orderBy(asc(familyGroups.createdAt)),
      this.dbService.db
        .select()
        .from(members)
        .where(eq(members.eventId, event.id))
        .orderBy(asc(members.createdAt)),
    ]);

    const isGlobalPin = event.pinMode === 'GLOBAL';

    return {
      event: { title: event.title, subtitle: event.subtitle, eventDate: event.eventDate },
      pinMode: event.pinMode,
      hasGlobalPin: Boolean(event.sharedPin),
      families: families.map((f) => ({
        id: f.id,
        name: f.name,
        alias: f.alias,
        avatarEmoji: f.avatarEmoji,
        accentColor: f.accentColor,
        hasPin: isGlobalPin ? Boolean(event.sharedPin) : Boolean(f.pin),
        members: people
          .filter((m) => m.familyGroupId === f.id)
          .map((m) => ({ id: m.id, fullName: m.fullName, isAdult: m.isAdult })),
      })),
    };
  }

  /** Otra casa se suma a una celebración que ya existe. */
  @Post('register-family')
  async registerFamily(
    @Body() body: FamilyFormBody,
    @Headers('x-invite-code') inviteCode: string | undefined,
    @CurrentVisitor() visitor: Visitor,
  ) {
    const event = await this.inviteService.resolve(inviteCode, visitor);
    const form = parseFamilyForm(body);

    const existing = await this.dbService.db
      .select()
      .from(familyGroups)
      .where(eq(familyGroups.eventId, event.id));

    const duplicate = existing.find(
      (f) => f.name.trim().toLowerCase() === form.name.toLowerCase(),
    );
    if (duplicate) {
      throw new BadRequestException(
        `Ya existe "${duplicate.name}". Selecciónala en la lista principal para entrar.`,
      );
    }
    if (existing.length >= MAX_FAMILIES_PER_EVENT) {
      throw new BadRequestException(
        `Esta celebración ya tiene ${MAX_FAMILIES_PER_EVENT} casas, que es el máximo`,
      );
    }

    // Si la celebración está vacía, la primera casa se queda como organizadora.
    const { family, member } = await this.dbService.db.transaction((tx) =>
      insertFamily(tx, event.id, form, existing.length === 0),
    );

    return this.buildSession(member, family, true);
  }

  @Post('login')
  async login(
    @Body() body: { memberId?: string; pin?: string },
    @Headers('x-invite-code') inviteCode: string | undefined,
    @CurrentVisitor() visitor: Visitor,
  ) {
    const event = await this.inviteService.resolve(inviteCode, visitor);

    const memberId = body.memberId?.trim();
    const pin = body.pin?.trim();

    if (!memberId || !pin) {
      throw new BadRequestException('Selecciona tu nombre e ingresa el PIN de 4 dígitos');
    }
    if (!/^\d{4}$/.test(pin)) {
      throw new BadRequestException('El PIN debe tener exactamente 4 dígitos numéricos');
    }

    // El integrante tiene que ser de la celebración del código.
    const [member] = await this.dbService.db
      .select()
      .from(members)
      .where(and(eq(members.id, memberId), eq(members.eventId, event.id)));

    if (!member) {
      throw new NotFoundException('Integrante no encontrado');
    }

    const [family] = await this.dbService.db
      .select()
      .from(familyGroups)
      .where(eq(familyGroups.id, member.familyGroupId));

    if (!family) {
      throw new NotFoundException('Grupo familiar no encontrado');
    }

    const familyKey = `pin:${family.id}`;
    const clientKey = `pin-client:${visitor.client}`;
    const originKey = `pin-origin:${visitor.origin}`;
    this.rateLimit.assertAllowed(familyKey, MAX_PIN_FAILURES_PER_FAMILY);
    this.rateLimit.assertAllowed(clientKey, MAX_PIN_FAILURES_PER_CLIENT);
    this.rateLimit.assertAllowed(originKey, MAX_PIN_FAILURES_PER_ORIGIN);

    let pinJustCreated = false;
    const isGlobalMode = event.pinMode === 'GLOBAL';
    const expectedPin = isGlobalMode ? event.sharedPin : family.pin;

    if (!expectedPin) {
      if (isGlobalMode) {
        // El PIN de todos lo define el organizador, no quien llegue primero.
        throw new UnauthorizedException(
          'El organizador todavía no configura el PIN. Pídeselo y vuelve a intentar.',
        );
      }
      await this.dbService.db
        .update(familyGroups)
        .set({ pin })
        .where(eq(familyGroups.id, family.id));
      pinJustCreated = true;
    } else if (expectedPin !== pin) {
      this.rateLimit.registerFailure(familyKey);
      this.rateLimit.registerFailure(clientKey);
      this.rateLimit.registerFailure(originKey);
      throw new UnauthorizedException(
        'PIN incorrecto. Si lo olvidaste, pídeselo al organizador.',
      );
    }

    this.rateLimit.clear(familyKey);
    return this.buildSession(member, family, pinJustCreated);
  }

  @Get('me')
  @UseGuards(AuthGuard)
  async me(@CurrentUser() user: AuthPayload) {
    const [member] = await this.dbService.db
      .select()
      .from(members)
      .where(eq(members.id, user.memberId));

    if (!member) {
      throw new UnauthorizedException('Integrante ya no existe');
    }

    const [family] = await this.dbService.db
      .select()
      .from(familyGroups)
      .where(eq(familyGroups.id, member.familyGroupId));

    return {
      member: this.toPublicMember(member),
      family: family ? this.toPublicFamily(family) : null,
    };
  }

  @Patch('onboarding')
  @UseGuards(AuthGuard)
  async completeOnboarding(
    @CurrentUser() user: AuthPayload,
    @Body() body: { seen?: boolean },
  ) {
    const seen = body.seen ?? true;
    await this.dbService.db
      .update(members)
      .set({ onboardingSeen: seen })
      .where(eq(members.id, user.memberId));
    return { onboardingSeen: seen };
  }

  private buildSession(member: MemberRow, family: FamilyRow, pinJustCreated: boolean) {
    const token = this.tokenService.sign({
      memberId: member.id,
      eventId: member.eventId,
      familyGroupId: family.id,
      fullName: member.fullName,
      isAdmin: member.isAdmin,
    });

    return {
      token,
      pinJustCreated,
      member: this.toPublicMember(member),
      family: this.toPublicFamily(family),
    };
  }

  private toPublicMember(member: MemberRow) {
    return {
      id: member.id,
      fullName: member.fullName,
      isAdult: member.isAdult,
      isAdmin: member.isAdmin,
      rsvpStatus: member.rsvpStatus,
      onboardingSeen: member.onboardingSeen,
      secretSantaOptIn: member.secretSantaOptIn,
    };
  }

  private toPublicFamily(family: FamilyRow) {
    return {
      id: family.id,
      name: family.name,
      alias: family.alias,
      avatarEmoji: family.avatarEmoji,
      accentColor: family.accentColor,
    };
  }
}
