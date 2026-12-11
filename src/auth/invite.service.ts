import { Injectable, UnauthorizedException } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { DatabaseService } from '../db/database.service.js';
import { eventConfig } from '../db/schema.js';
import { generateInviteCode, normalizeInviteCode } from './invite-code.js';
import { RateLimitService } from './rate-limit.service.js';

// Muchos celulares comparten la misma IP, así que el margen es amplio.
const MAX_CODE_FAILURES = 30;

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
  async resolve(rawCode: string | undefined, clientKey: string): Promise<EventRow> {
    const limitKey = `invite:${clientKey}`;
    this.rateLimit.assertAllowed(limitKey, MAX_CODE_FAILURES);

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
      this.rateLimit.registerFailure(limitKey);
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
