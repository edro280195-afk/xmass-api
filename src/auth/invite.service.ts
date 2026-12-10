import { Injectable, UnauthorizedException } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { DatabaseService } from '../db/database.service.js';
import { eventConfig } from '../db/schema.js';
import {
  generateInviteCode,
  inviteCodesMatch,
  isInviteRequired,
  normalizeInviteCode,
} from './invite-code.js';
import { RateLimitService } from './rate-limit.service.js';

const MAX_CODE_FAILURES = 15;

@Injectable()
export class InviteService {
  constructor(
    private readonly dbService: DatabaseService,
    private readonly rateLimit: RateLimitService,
  ) {}

  async getCode(): Promise<string | null> {
    const [config] = await this.dbService.db
      .select({ inviteCode: eventConfig.inviteCode })
      .from(eventConfig)
      .where(eq(eventConfig.id, 'navidad-2026'));
    return config?.inviteCode ?? null;
  }

  async regenerate(): Promise<string> {
    const code = generateInviteCode();
    await this.dbService.db
      .update(eventConfig)
      .set({ inviteCode: code, updatedAt: new Date() })
      .where(eq(eventConfig.id, 'navidad-2026'));
    return code;
  }

  /**
   * Lanza 401 si el código no coincide con el de la invitación familiar.
   * Con INVITE_REQUIRED=false no pide nada (útil mientras la app se prueba).
   */
  async assertValid(rawCode: string | undefined, clientKey: string): Promise<void> {
    if (!isInviteRequired()) return;

    const limitKey = `invite:${clientKey}`;
    this.rateLimit.assertAllowed(limitKey, MAX_CODE_FAILURES);

    // Una petición sin código no cuenta como intento de adivinarlo.
    if (!normalizeInviteCode(rawCode)) {
      throw new UnauthorizedException('Necesitas el código de invitación de la familia');
    }

    if (!inviteCodesMatch(rawCode, await this.getCode())) {
      this.rateLimit.registerFailure(limitKey);
      throw new UnauthorizedException('Ese código de invitación no es correcto');
    }

    this.rateLimit.clear(limitKey);
  }
}
