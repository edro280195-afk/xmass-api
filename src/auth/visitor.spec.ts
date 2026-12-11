import { identifyVisitor } from './visitor.js';

// Direcciones de ejemplo, con la misma forma que llegan en producción.
const HOUSE = '198.51.100.20';
const VERCEL_A = '192.0.2.1';
const VERCEL_B = '192.0.2.99';
const RENDER = '192.0.2.200';
const INVENTED = '203.0.113.77';

/** Familia, Vercel y la entrada de Render. */
const throughWeb = (house: string, vercel: string) =>
  identifyVisitor(
    {
      'x-vercel-proxied-for': house,
      'x-forwarded-for': [house, vercel, RENDER].join(', '),
      'cf-connecting-ip': vercel,
    },
    vercel,
  );

/** Directo al servidor, sin pasar por la web. */
const direct = (house: string, invented: string[] = []) =>
  identifyVisitor(
    { 'x-forwarded-for': [...invented, house, RENDER].join(', '), 'cf-connecting-ip': house },
    house,
  );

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

  it('por la web nadie puede hacerse pasar por otra casa', () => {
    // Visto en producción: Vercel a veces deja pasar la ruta y su otro dato inventados.
    const visitor = identifyVisitor({
      'x-vercel-proxied-for': HOUSE,
      'x-forwarded-for': [INVENTED, INVENTED, VERCEL_A, RENDER].join(', '),
      'x-vercel-forwarded-for': INVENTED,
      'cf-connecting-ip': VERCEL_A,
    });
    expect(visitor.client).toBe(HOUSE);
  });

  it('si Vercel deja de avisar quién es, lo saca de la ruta', () => {
    const visitor = identifyVisitor({
      'x-forwarded-for': [HOUSE, VERCEL_A, RENDER].join(', '),
      'cf-connecting-ip': VERCEL_A,
    });
    expect(visitor.client).toBe(HOUSE);
  });

  it('directo al servidor reconoce la conexión', () => {
    expect(direct(HOUSE)).toEqual({ client: HOUSE, origin: HOUSE });
  });

  it('directo al servidor, inventar no cambia la puerta', () => {
    expect(direct(HOUSE, [INVENTED]).origin).toBe(HOUSE);
  });

  it('sin intermediarios usa la dirección de la conexión', () => {
    expect(identifyVisitor({}, '::ffff:127.0.0.1')).toEqual({
      client: '127.0.0.1',
      origin: '127.0.0.1',
    });
  });

  it('ignora lo que no sea una dirección', () => {
    const visitor = identifyVisitor({
      'x-forwarded-for': `cualquier cosa, ${HOUSE}`,
      'cf-connecting-ip': HOUSE,
    });
    expect(visitor.client).toBe(HOUSE);
  });

  it('cuenta juntas las direcciones IPv6 de una misma casa', () => {
    const key = (address: string) => throughWeb(address, VERCEL_A).client;
    expect(key('2001:db8:aa:1::5')).toBe(key('2001:0db8:00aa:0001:9999:8888:7777:6666'));
    expect(key('2001:db8:aa:2::5')).not.toBe(key('2001:db8:aa:1::5'));
  });
});
