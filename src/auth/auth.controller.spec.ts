import { HttpException, UnauthorizedException } from '@nestjs/common';
import type { DatabaseService } from '../db/database.service.js';
import { familyGroups, members } from '../db/schema.js';
import { AuthController } from './auth.controller.js';
import type { InviteService } from './invite.service.js';
import { RateLimitService } from './rate-limit.service.js';
import { TokenService } from './token.service.js';

const event = { id: 'ev1', title: 'Navidad', pinMode: 'FAMILY', sharedPin: null };
const family = {
  id: 'f1',
  eventId: 'ev1',
  name: 'Familia Prueba',
  alias: 'Los Probadores',
  avatarEmoji: 'pine',
  accentColor: '#e11d38',
  pin: '1234',
};
const member = {
  id: 'm1',
  eventId: 'ev1',
  familyGroupId: 'f1',
  fullName: 'Ana',
  isAdmin: false,
};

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
        const done = Promise.resolve(undefined);
        return Object.assign(done, {
          returning: async () => [{ id: `new-${inserted.length}`, ...values }],
        });
      },
    }),
    update: () => ({ set: () => ({ where: async () => undefined }) }),
    transaction: async <T>(work: (tx: unknown) => Promise<T>) => work(db),
  };
  return { service: { db } as unknown as DatabaseService, inserted };
}

function buildController(rows: Map<unknown, unknown[]>) {
  const database = fakeDatabase(rows);
  const invite = { resolve: vi.fn(async () => event) };
  const controller = new AuthController(
    database.service,
    new TokenService(),
    invite as unknown as InviteService,
    new RateLimitService(),
  );
  return { controller, invite, inserted: database.inserted };
}

const newFamily = {
  name: 'Familia Nueva',
  alias: 'Los Nuevos',
  pin: '4321',
  members: [{ fullName: 'Luis' }, { fullName: 'Sofi', isAdult: false }],
  selectedMemberIndex: 0,
};

describe('AuthController', () => {
  const loginRows = new Map<unknown, unknown[]>([
    [members, [member]],
    [familyGroups, [family]],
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
    invite.resolve.mockRejectedValueOnce(new UnauthorizedException('sin código'));
    await expect(
      controller.login({ memberId: 'm1', pin: '1234' }, undefined, '10.0.0.1'),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('quien crea su Navidad queda como organizador y recibe su código', async () => {
    const { controller, inserted } = buildController(new Map());

    const session = await controller.createEvent(
      { ...newFamily, title: 'Navidad de los Nuevos' },
      '10.0.0.1',
    );

    expect(session.inviteCode).toMatch(/^[A-Z2-9]{8}$/);
    const people = inserted.filter((row) => 'fullName' in row);
    expect(people.map((p) => p['isAdmin'])).toEqual([true, false]);
    // Todo queda dentro de la celebración recién creada.
    const eventId = inserted[0]['id'];
    expect(inserted.slice(1).every((row) => row['eventId'] === eventId)).toBe(true);
  });

  it('una casa que se suma no confirma asistencia ni queda como organizadora', async () => {
    const { controller, inserted } = buildController(new Map([[familyGroups, [family]]]));

    await controller.registerFamily(newFamily, 'CODIGO', '10.0.0.1');

    const people = inserted.filter((row) => 'fullName' in row);
    expect(people.map((p) => p['rsvpStatus'])).toEqual(['PENDING', 'PENDING']);
    expect(people.map((p) => p['onboardingSeen'])).toEqual([true, false]);
    expect(people.map((p) => p['isAdmin'])).toEqual([false, false]);
    expect(people.every((p) => p['eventId'] === 'ev1')).toBe(true);
  });
});
