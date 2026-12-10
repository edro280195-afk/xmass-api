import { TokenService } from './token.service.js';

const payload = {
  memberId: 'm1',
  familyGroupId: 'f1',
  fullName: 'Prueba',
  isAdmin: false,
};

describe('TokenService', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('verifica una sesión propia y rechaza una alterada', () => {
    const service = new TokenService();
    const token = service.sign(payload);
    expect(service.verify(token).memberId).toBe('m1');

    const [header, , signature] = token.split('.');
    const forged = Buffer.from(
      JSON.stringify({ ...payload, isAdmin: true, exp: 9999999999 }),
    ).toString('base64url');
    expect(() => service.verify(`${header}.${forged}.${signature}`)).toThrow();
  });

  it('firma recursos y no acepta la firma de otro', () => {
    const service = new TokenService();
    const signature = service.signResource('photo:1');
    expect(service.verifyResource('photo:1', signature)).toBe(true);
    expect(service.verifyResource('photo:2', signature)).toBe(false);
    expect(service.verifyResource('photo:1', undefined)).toBe(false);
  });

  it('no arranca en producción sin JWT_SECRET', () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('JWT_SECRET', '');
    expect(() => new TokenService()).toThrow(/JWT_SECRET/);
  });
});
