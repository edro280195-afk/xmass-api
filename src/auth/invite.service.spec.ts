import { HttpException, UnauthorizedException } from '@nestjs/common';
import type { DatabaseService } from '../db/database.service.js';
import { InviteService } from './invite.service.js';
import { RateLimitService } from './rate-limit.service.js';

/** Base de datos falsa: devuelve las filas que se le pidan en cada búsqueda. */
function buildService(...answers: unknown[][]) {
  let call = 0;
  const db = {
    select: () => ({
      from: () => ({ where: async () => answers[Math.min(call++, answers.length - 1)] }),
    }),
  };
  return new InviteService({ db } as unknown as DatabaseService, new RateLimitService());
}

const event = { id: 'ev1', inviteCode: 'ABCD2345' };

describe('InviteService.resolve', () => {
  it('sin código no deja ver nada', async () => {
    const service = buildService([event]);
    await expect(service.resolve(undefined, '10.0.0.1')).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('devuelve la celebración a la que pertenece el código', async () => {
    const service = buildService([event]);
    await expect(service.resolve('abcd-2345', '10.0.0.1')).resolves.toEqual(event);
  });

  it('un código que no existe no abre ninguna', async () => {
    const service = buildService([]);
    await expect(service.resolve('ZZZZ9999', '10.0.0.1')).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('frena a quien prueba códigos, aunque entre medio acierte con el suyo', async () => {
    const misses = Array.from({ length: 29 }, () => [] as unknown[]);
    const service = buildService(...misses, [event], [], [event]);
    const attempt = () => service.resolve('ZZZZ9999', '10.0.0.9');

    for (let i = 0; i < 29; i++) await expect(attempt()).rejects.toThrow();
    await expect(attempt()).resolves.toEqual(event);
    await expect(attempt()).rejects.toThrow();
    await expect(attempt()).rejects.toSatisfy(
      (err: unknown) => err instanceof HttpException && err.getStatus() === 429,
    );
  });
});
