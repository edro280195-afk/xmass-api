import { UnauthorizedException } from '@nestjs/common';
import type { DatabaseService } from '../db/database.service.js';
import { InviteService } from './invite.service.js';
import { RateLimitService } from './rate-limit.service.js';

/** Base de datos falsa que siempre responde con el código ABC234. */
function buildService() {
  const rows = [{ inviteCode: 'ABC234' }];
  const query = Object.assign(Promise.resolve(rows), { where: async () => rows });
  const db = { select: () => ({ from: () => query }) };
  return new InviteService(
    { db } as unknown as DatabaseService,
    new RateLimitService(),
  );
}

describe('InviteService.assertValid', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('exige el código cuando INVITE_REQUIRED no está definida', async () => {
    vi.stubEnv('INVITE_REQUIRED', '');
    const service = buildService();
    await expect(service.assertValid(undefined, '10.0.0.1')).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    await expect(service.assertValid('ZZZZZZ', '10.0.0.1')).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    await expect(service.assertValid('abc-234', '10.0.0.1')).resolves.toBeUndefined();
  });

  it('deja pasar sin código cuando INVITE_REQUIRED=false', async () => {
    vi.stubEnv('INVITE_REQUIRED', 'false');
    const service = buildService();
    await expect(service.assertValid(undefined, '10.0.0.1')).resolves.toBeUndefined();
    await expect(service.assertValid('ZZZZZZ', '10.0.0.1')).resolves.toBeUndefined();
  });
});
