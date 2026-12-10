import { HttpException, UnauthorizedException } from '@nestjs/common';
import type { DatabaseService } from '../db/database.service.js';
import { eventConfig, familyGroups, members } from '../db/schema.js';
import { AuthController } from './auth.controller.js';
import type { InviteService } from './invite.service.js';
import { RateLimitService } from './rate-limit.service.js';
import { TokenService } from './token.service.js';

const family = {
  id: 'f1',
  name: 'Familia Prueba',
  alias: 'Los Probadores',
  avatarEmoji: 'pine',
  accentColor: '#e11d38',
  pin: '1234',
};
const member = { id: 'm1', familyGroupId: 'f1', fullName: 'Ana', isAdmin: false };

/** Base de datos falsa: devuelve filas según la tabla y guarda lo insertado. */
function fakeDatabase(rows: Map<unknown, unknown[]>) {
  const inserted: Array<Record<string, unknown>> = [];
  const db = {
    select: () => ({
      from: (table: unknown) => {
        const result = Promise.resolve(rows.get(table) ?? []);
        return Object.assign(result, { where: () => result });
      },
    }),
    insert: () => ({
      values: (values: Record<string, unknown>) => {
        inserted.push(values);
        return { returning: async () => [{ id: `new-${inserted.length}`, ...values }] };
      },
    }),
    update: () => ({ set: () => ({ where: async () => undefined }) }),
  };
  return { service: { db } as unknown as DatabaseService, inserted };
}

function buildController(rows: Map<unknown, unknown[]>) {
  const database = fakeDatabase(rows);
  const invite = { assertValid: vi.fn(async () => undefined) };
  const controller = new AuthController(
    database.service,
    new TokenService(),
    invite as unknown as InviteService,
    new RateLimitService(),
  );
  return { controller, invite, inserted: database.inserted };
}

describe('AuthController', () => {
  const loginRows = new Map<unknown, unknown[]>([
    [members, [member]],
    [familyGroups, [family]],
    [eventConfig, [{ pinMode: 'FAMILY', sharedPin: null }]],
  ]);

  it('bloquea después de seis PIN incorrectos, incluso si luego aciertan', async () => {
    const { controller } = buildController(loginRows);
    const attempt = (pin: string) =>
      controller.login({ memberId: 'm1', pin }, 'CODIGO', '10.0.0.1');

    for (let i = 0; i < 6; i++) {
      await expect(attempt('0000')).rejects.toBeInstanceOf(UnauthorizedException);
    }
    await expect(attempt('1234')).rejects.toSatisfy(
      (err: unknown) => err instanceof HttpException && err.getStatus() === 429,
    );
  });

  it('no deja entrar si el código de invitación falla', async () => {
    const { controller, invite } = buildController(loginRows);
    invite.assertValid.mockRejectedValueOnce(new UnauthorizedException('sin código'));
    await expect(
      controller.login({ memberId: 'm1', pin: '1234' }, undefined, '10.0.0.1'),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('registra a la familia sin confirmar la asistencia de nadie', async () => {
    const { controller, inserted } = buildController(new Map());

    await controller.registerFamily(
      {
        name: 'Familia Nueva',
        alias: 'Los Nuevos',
        pin: '4321',
        members: [{ fullName: 'Luis' }, { fullName: 'Sofi', isAdult: false }],
        selectedMemberIndex: 0,
      },
      'CODIGO',
      '10.0.0.1',
    );

    const people = inserted.filter((row) => 'fullName' in row);
    expect(people.map((p) => p['rsvpStatus'])).toEqual(['PENDING', 'PENDING']);
    expect(people.map((p) => p['onboardingSeen'])).toEqual([true, false]);
  });
});
