import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import zlib from 'node:zlib';
import { Injectable, Logger } from '@nestjs/common';
import { type LinkPreview, readPreview } from './link-reader.js';
import { isPublicAddress } from './public-address.js';

const MAX_REDIRECTS = 5;
const TIMEOUT_MS = 8000;
const MAX_BYTES = 1_500_000;
const USER_AGENT = 'Mozilla/5.0 (compatible; NavidadEnFamilia/1.0; vista previa de enlaces)';

/**
 * Entra a la página de un enlace para traer nombre, foto y precio.
 *
 * El enlace lo escribe cualquier persona, así que el servidor solo visita
 * direcciones públicas: nunca su propia red interna.
 */
@Injectable()
export class LinkPreviewService {
  private readonly logger = new Logger(LinkPreviewService.name);

  /** Nunca falla: si la tienda no responde, el nombre sale del propio enlace. */
  async preview(link: string): Promise<LinkPreview> {
    try {
      const page = await this.fetchPage(link);
      return readPreview(page.html, page.finalUrl, link);
    } catch (error) {
      this.logger.debug(`Sin vista previa: ${(error as Error).message}`);
      return readPreview('', link);
    }
  }

  private async fetchPage(link: string): Promise<{ html: string; finalUrl: string }> {
    const signal = AbortSignal.timeout(TIMEOUT_MS);
    let current = new URL(link);

    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      assertAllowedUrl(current);
      const response = await request(current, signal);
      const status = response.statusCode ?? 0;
      const location = response.headers.location;

      // Los enlaces cortos redirigen; cada salto se vuelve a revisar.
      if (status >= 300 && status < 400 && location) {
        response.destroy();
        current = new URL(location, current);
        continue;
      }
      const isHtml = String(response.headers['content-type'] ?? '').includes('html');
      if (status >= 400 || !isHtml) {
        response.destroy();
        return { html: '', finalUrl: current.href };
      }
      return { html: await readBody(response), finalUrl: current.href };
    }
    return { html: '', finalUrl: current.href };
  }
}

export function assertAllowedUrl(url: URL): void {
  const webProtocol = url.protocol === 'http:' || url.protocol === 'https:';
  const webPort = !url.port || url.port === '80' || url.port === '443';
  if (!webProtocol || !webPort || url.username || url.password) {
    throw new Error('Enlace no permitido');
  }
  // Una IP escrita en el enlace no pasa por la búsqueda de nombres: se revisa aquí.
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(host) && !isPublicAddress(host)) {
    throw new Error('Dirección no permitida');
  }
}

/** Revisa la dirección justo al conectar, para que un dominio no apunte hacia dentro. */
const publicLookup: net.LookupFunction = (hostname, options, callback) => {
  dns.lookup(hostname, { all: true }, (error, addresses) => {
    if (error) return callback(error, '');
    if (addresses.length === 0 || addresses.some((a) => !isPublicAddress(a.address))) {
      return callback(new Error('Dirección no permitida'), '');
    }
    if (options.all) return callback(null, addresses);
    return callback(null, addresses[0].address, addresses[0].family);
  });
};

function request(url: URL, signal: AbortSignal): Promise<http.IncomingMessage> {
  const client = url.protocol === 'https:' ? https : http;
  return new Promise((resolve, reject) => {
    const outgoing = client.get(
      url,
      {
        agent: false,
        lookup: publicLookup,
        signal,
        headers: {
          'user-agent': USER_AGENT,
          accept: 'text/html,application/xhtml+xml',
          'accept-language': 'es-MX,es;q=0.9',
          'accept-encoding': 'gzip, br',
        },
      },
      resolve,
    );
    outgoing.on('error', reject);
  });
}

/** Lee hasta un tope: el nombre y la foto vienen al principio de la página. */
function readBody(response: http.IncomingMessage): Promise<string> {
  const encoding = response.headers['content-encoding'];
  const stream =
    encoding === 'gzip'
      ? response.pipe(zlib.createGunzip())
      : encoding === 'br'
        ? response.pipe(zlib.createBrotliDecompress())
        : response;

  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let size = 0;
    const finish = () => {
      resolve(Buffer.concat(chunks).toString('utf8'));
      response.destroy();
    };
    stream.on('data', (chunk: Buffer) => {
      chunks.push(chunk);
      size += chunk.length;
      if (size >= MAX_BYTES) finish();
    });
    stream.on('end', finish);
    stream.on('error', finish);
    response.on('error', finish);
    response.on('aborted', finish);
  });
}
