import { identifyVisitor } from './visitor.js';

// Direcciones de ejemplo, con la misma forma que llegan en producción.
const HOUSE = '198.51.100.20';
const VERCEL_A = '192.0.2.1';
const VERCEL_B = '192.0.2.99';

const throughWeb = (house: string, vercel: string) =>
  identifyVisitor({ 'x-vercel-forwarded-for': house, 'cf-connecting-ip': vercel }, vercel);

describe('identifyVisitor', () => {
  it('por la web reconoce a la familia aunque Vercel cambie de dirección', () => {
    expect(throughWeb(HOUSE, VERCEL_A).client).toBe(HOUSE);
    expect(throughWeb(HOUSE, VERCEL_B).client).toBe(HOUSE);
  });

  it('no confunde a dos familias que entran por la misma puerta', () => {
    const first = throughWeb(HOUSE, VERCEL_A);
    const second = throughWeb('203.0.113.5', VERCEL_A);
    expect(first.client).not.toBe(second.client);
    expect(first.origin).toBe(second.origin);
  });

  it('sin pasar por la web usa la dirección que escribe Cloudflare', () => {
    expect(identifyVisitor({ 'cf-connecting-ip': HOUSE }, '10.0.0.1')).toEqual({
      client: HOUSE,
      origin: HOUSE,
    });
  });

  it('sin intermediarios usa la dirección de la conexión', () => {
    expect(identifyVisitor({}, '::ffff:127.0.0.1')).toEqual({
      client: '127.0.0.1',
      origin: '127.0.0.1',
    });
  });

  it('ignora lo que no sea una dirección', () => {
    const visitor = identifyVisitor({
      'x-vercel-forwarded-for': 'cualquier cosa',
      'cf-connecting-ip': HOUSE,
    });
    expect(visitor.client).toBe(HOUSE);
  });

  it('cuenta juntas las direcciones IPv6 de una misma casa', () => {
    const key = (address: string) => identifyVisitor({ 'cf-connecting-ip': address }).origin;
    expect(key('2001:db8:aa:1::5')).toBe(key('2001:0db8:00aa:0001:9999:8888:7777:6666'));
    expect(key('2001:db8:aa:2::5')).not.toBe(key('2001:db8:aa:1::5'));
  });
});
