import crypto from 'node:crypto';
import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';

export interface CloudinaryConfig {
  cloudName: string;
  apiKey: string;
  apiSecret: string;
}

export interface StoredImage {
  id: string;
  url: string;
}

const FOLDER = 'navidad-2026';
const THUMB_TRANSFORM = 'c_fill,g_auto,w_480,h_480,q_auto,f_auto';
const TIMEOUT_MS = 30_000;
const UNAVAILABLE = 'No se pudo guardar el cambio en el almacén de fotos. Intenta otra vez.';

/** Lee CLOUDINARY_URL tal como la da su panel: cloudinary://llave:secreto@nube */
export function parseCloudinaryUrl(value: string | undefined): CloudinaryConfig | null {
  const match = /^cloudinary:\/\/([^:\s]+):([^@\s]+)@([\w-]+)\/?$/.exec(value?.trim() ?? '');
  if (!match) return null;
  const [, apiKey, apiSecret, cloudName] = match;
  return { cloudName, apiKey, apiSecret };
}

/** Firma que pide Cloudinary: parámetros en orden alfabético más el secreto, en SHA-1. */
export function signCloudinaryParams(
  params: Record<string, string>,
  apiSecret: string,
): string {
  const payload = Object.keys(params)
    .sort()
    .map((key) => `${key}=${params[key]}`)
    .join('&');
  return crypto
    .createHash('sha1')
    .update(payload + apiSecret)
    .digest('hex');
}

/** Miniatura cuadrada que Cloudinary recorta al vuelo, cuidando las caras. */
export function cloudThumbUrl(url: string): string {
  return url.replace('/image/upload/', `/image/upload/${THUMB_TRANSFORM}/`);
}

/**
 * Guarda las fotos en Cloudinary. El disco de Render se borra en cada despliegue
 * y la base de datos gratuita es pequeña, así que en producción van aquí.
 */
@Injectable()
export class CloudPhotoStorage {
  private readonly logger = new Logger(CloudPhotoStorage.name);
  private readonly config = parseCloudinaryUrl(process.env.CLOUDINARY_URL);

  constructor() {
    if (!this.config) {
      this.logger.warn(
        process.env.CLOUDINARY_URL
          ? 'CLOUDINARY_URL no tiene el formato esperado: las fotos se guardan en la base de datos'
          : 'Sin CLOUDINARY_URL: las fotos se guardan en la base de datos',
      );
    }
  }

  get enabled(): boolean {
    return this.config !== null;
  }

  async upload(dataUrl: string): Promise<StoredImage> {
    // El nombre al azar hace que el enlace sea imposible de adivinar.
    const result = await this.call<{ public_id: string; secure_url: string }>(
      'upload',
      { folder: FOLDER, public_id: crypto.randomBytes(16).toString('hex') },
      dataUrl,
    );
    return { id: result.public_id, url: result.secure_url };
  }

  async remove(id: string): Promise<void> {
    const { result } = await this.call<{ result: string }>('destroy', {
      invalidate: 'true',
      public_id: id,
    });
    if (result !== 'ok' && result !== 'not found') {
      this.logger.error(`Cloudinary no borró la foto: ${result}`);
      throw new ServiceUnavailableException(UNAVAILABLE);
    }
  }

  private async call<T>(
    action: 'upload' | 'destroy',
    params: Record<string, string>,
    file?: string,
  ): Promise<T> {
    if (!this.config) {
      throw new ServiceUnavailableException('El almacén de fotos no está configurado');
    }

    const signed = { ...params, timestamp: String(Math.floor(Date.now() / 1000)) };
    const form = new FormData();
    if (file) form.set('file', file);
    for (const [key, value] of Object.entries(signed)) form.set(key, value);
    form.set('api_key', this.config.apiKey);
    form.set('signature', signCloudinaryParams(signed, this.config.apiSecret));

    let response: Response;
    try {
      response = await fetch(
        `https://api.cloudinary.com/v1_1/${this.config.cloudName}/image/${action}`,
        { method: 'POST', body: form, signal: AbortSignal.timeout(TIMEOUT_MS) },
      );
    } catch (error) {
      this.logger.error(`Cloudinary no respondió: ${(error as Error).message}`);
      throw new ServiceUnavailableException(UNAVAILABLE);
    }

    if (!response.ok) {
      this.logger.error(`Cloudinary respondió ${response.status}: ${await response.text()}`);
      throw new ServiceUnavailableException(UNAVAILABLE);
    }
    return (await response.json()) as T;
  }
}
