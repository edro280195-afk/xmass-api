import { assertAllowedUrl } from './link-preview.service.js';
import { isPublicAddress } from './public-address.js';

describe('a dónde puede entrar el servidor', () => {
  it('acepta direcciones de internet', () => {
    expect(isPublicAddress('142.250.72.14')).toBe(true);
    expect(isPublicAddress('2607:f8b0:4000::200e')).toBe(true);
  });

  it('rechaza su propia red y la de la nube', () => {
    for (const address of [
      '127.0.0.1',
      '10.1.2.3',
      '172.20.0.1',
      '192.168.1.1',
      '169.254.169.254',
      '0.0.0.0',
      '::1',
      'fd00::1',
      'fe80::1',
      '::ffff:127.0.0.1',
      'no-es-una-ip',
    ]) {
      expect(isPublicAddress(address), address).toBe(false);
    }
  });

  it('rechaza enlaces con otros protocolos, puertos o IP internas', () => {
    for (const link of [
      'ftp://ejemplo.com/x',
      'http://ejemplo.com:5432/',
      'http://usuario:clave@ejemplo.com/',
      'http://127.0.0.1/',
      'http://[::1]/',
      'http://2130706433/',
    ]) {
      expect(() => assertAllowedUrl(new URL(link)), link).toThrow();
    }
    expect(() => assertAllowedUrl(new URL('https://www.amazon.com.mx/dp/B01'))).not.toThrow();
  });
});
