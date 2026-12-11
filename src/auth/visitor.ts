import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';
import type { IncomingHttpHeaders } from 'node:http';
import { isIP } from 'node:net';

/** Quién hace una petición, para frenar abusos sin castigar a los demás. */
export interface Visitor {
  /** El celular o la casa de quien usa la app. */
  client: string;
  /**
   * La puerta por la que entró al servidor. No se puede falsificar, pero cuando
   * la visita pasa por la web es una dirección de Vercel que usan muchas familias.
   */
  origin: string;
}

/**
 * Entre la familia y este servidor hay intermediarios (medido en producción):
 * - `cf-connecting-ip` lo escribe Cloudflare, la entrada de Render, y rechaza
 *   las peticiones que ya lo traen puesto. Esa es la puerta.
 * - `x-forwarded-for` es la lista de por dónde pasó la visita. Justo antes de la
 *   puerta va quien la usó: por la web, la familia, anotada por Vercel.
 *
 * Quien llame directo al servidor sí puede inventar esa parte de la lista, y por
 * eso cada freno cuenta además por `origin`. No se usa `x-vercel-forwarded-for`
 * porque en producción a veces deja pasar uno inventado.
 */
export function identifyVisitor(headers: IncomingHttpHeaders, fallbackIp?: string): Visitor {
  const origin =
    addressKey(String(headers['cf-connecting-ip'] ?? '')) ??
    addressKey(fallbackIp ?? '') ??
    'desconocido';
  const path = String(headers['x-forwarded-for'] ?? '')
    .split(',')
    .map(addressKey);
  const door = path.lastIndexOf(origin);
  const client = (door > 0 ? path[door - 1] : null) ?? origin;
  return { client, origin };
}

export const CurrentVisitor = createParamDecorator(
  (_data: unknown, context: ExecutionContext): Visitor => {
    const request = context.switchToHttp().getRequest<Request>();
    return identifyVisitor(request.headers, request.ip);
  },
);

/** La dirección lista para usarse como llave, o null si no es una dirección. */
function addressKey(raw: string): string | null {
  // Una dirección IPv4 a veces llega disfrazada de IPv6.
  const address = raw.trim().replace(/^::ffff:(?=\d+\.)/i, '');
  const version = isIP(address);
  if (version === 4) return address;
  if (version === 6) return ipv6Block(address);
  return null;
}

/** Cada casa recibe millones de direcciones IPv6: se cuentan juntas por su bloque. */
function ipv6Block(address: string): string {
  const [head, tail] = address.toLowerCase().split('%')[0].split('::');
  const before = head ? head.split(':') : [];
  const after = tail ? tail.split(':') : [];
  const zeros = tail === undefined ? 0 : Math.max(0, 8 - before.length - after.length);
  return [...before, ...Array<string>(zeros).fill('0'), ...after]
    .slice(0, 4)
    .map((group) => group.replace(/^0+(?=.)/, ''))
    .join(':');
}
