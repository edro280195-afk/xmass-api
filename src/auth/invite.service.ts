import { Injectable, UnauthorizedException } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { DatabaseService } from '../db/database.service.js';
import { eventConfig } from '../db/schema.js';
import { generateInviteCode, normalizeInviteCode } from './invite-code.js';
import { RateLimitService } from './rate-limit.service.js';
import type { Visitor } from './visitor.js';

// Muchos celulares comparten la misma IP, así que el margen es amplio.
const MAX_CODE_FAILURES_PER_CLIENT = 30;
// Por una misma puerta de la web entran muchas familias: este tope solo debe
// alcanzarlo quien inventa direcciones.
const MAX_CODE_FAILURES_PER_ORIGIN = 300;

export type EventRow = typeof eventConfig.$inferSelect;

@Injectable()
export class InviteService {
  constructor(
    private readonly dbService: DatabaseService,
    private readonly rateLimit: RateLimitService,
  ) {}

  /**
   * El código es la llave de cada familia: dice a qué celebración se quiere
   * entrar. Lanza 401 si no corresponde a ninguna.
   */
  async resolve(rawCode: string | undefined, visitor: Visitor): Promise<EventRow> {
    const clientKey = `invite:${visitor.client}`;
    const originKey = `invite-origin:${visitor.origin}`;
    this.rateLimit.assertAllowed(clientKey, MAX_CODE_FAILURES_PER_CLIENT);
    this.rateLimit.assertAllowed(originKey, MAX_CODE_FAILURES_PER_ORIGIN);

    const code = normalizeInviteCode(rawCode);
    // Una petición sin código no cuenta como intento de adivinarlo.
    if (!code) {
      throw new UnauthorizedException('Necesitas el código de invitación de tu familia');
    }

    const [event] = await this.dbService.db
      .select()
      .from(eventConfig)
      .where(eq(eventConfig.inviteCode, code));

    // Acertar no borra los fallos: si no, bastaría un código propio para seguir adivinando.
    if (!event) {
      this.rateLimit.registerFailure(clientKey);
      this.rateLimit.registerFailure(originKey);
      throw new UnauthorizedException('Ese código de invitación no es correcto');
    }
    return event;
  }

  async regenerate(eventId: string): Promise<string> {
    const code = generateInviteCode();
    await this.dbService.db
      .update(eventConfig)
      .set({ inviteCode: code, updatedAt: new Date() })
      .where(eq(eventConfig.id, eventId));
    return code;
  }
}
