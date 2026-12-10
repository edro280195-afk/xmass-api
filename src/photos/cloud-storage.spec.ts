import { ServiceUnavailableException } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CloudPhotoStorage,
  cloudThumbUrl,
  parseCloudinaryUrl,
  signCloudinaryParams,
} from './cloud-storage.js';

const ENV_URL = 'cloudinary://111222333:secreto-de-prueba@nube-demo';

function buildStorage(url: string | undefined = ENV_URL): CloudPhotoStorage {
  vi.stubEnv('CLOUDINARY_URL', url ?? '');
  return new CloudPhotoStorage();
}

describe('almacén de fotos en la nube', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('lee la variable tal como la entrega Cloudinary', () => {
    expect(parseCloudinaryUrl(ENV_URL)).toEqual({
      apiKey: '111222333',
      apiSecret: 'secreto-de-prueba',
      cloudName: 'nube-demo',
    });
    expect(parseCloudinaryUrl('')).toBeNull();
    expect(parseCloudinaryUrl('https://otra-cosa.com')).toBeNull();
  });

  it('firma igual que el ejemplo de la documentación de Cloudinary', () => {
    const signature = signCloudinaryParams(
      {
        timestamp: '1315060510',
        public_id: 'sample_image',
        eager: 'w_400,h_300,c_pad|w_260,h_200,c_crop',
      },
      'abcd',
    );
    expect(signature).toBe('bfd09f95f331f558cbd1320e67aa8d488770583e');
  });

  it('arma la miniatura a partir del enlace de la foto', () => {
    expect(cloudThumbUrl('https://res.cloudinary.com/demo/image/upload/v1/a/b.jpg')).toBe(
      'https://res.cloudinary.com/demo/image/upload/c_fill,g_auto,w_480,h_480,q_auto,f_auto/v1/a/b.jpg',
    );
  });

  it('queda apagado si no hay configuración', () => {
    expect(buildStorage('').enabled).toBe(false);
  });

  it('sube la foto firmada y sin mandar el secreto', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ public_id: 'navidad-2026/abc', secure_url: 'https://x/y.jpg' })),
    );
    vi.stubGlobal('fetch', fetchMock);

    const stored = await buildStorage().upload('data:image/jpeg;base64,AAAA');

    expect(stored).toEqual({ id: 'navidad-2026/abc', url: 'https://x/y.jpg' });
    const [endpoint, options] = fetchMock.mock.calls[0] as [string, { body: FormData }];
    expect(endpoint).toBe('https://api.cloudinary.com/v1_1/nube-demo/image/upload');
    const form = options.body;
    expect(form.get('file')).toBe('data:image/jpeg;base64,AAAA');
    expect(form.get('api_key')).toBe('111222333');
    expect(form.get('signature')).toBe(
      signCloudinaryParams(
        {
          folder: String(form.get('folder')),
          public_id: String(form.get('public_id')),
          timestamp: String(form.get('timestamp')),
        },
        'secreto-de-prueba',
      ),
    );
    expect([...form.values()]).not.toContain('secreto-de-prueba');
  });

  it('avisa con claridad si Cloudinary rechaza la subida', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('no', { status: 401 })));
    await expect(buildStorage().upload('data:image/jpeg;base64,AAAA')).rejects.toThrow(
      ServiceUnavailableException,
    );
  });

  it('da por borrada una foto que ya no existía', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response(JSON.stringify({ result: 'not found' }))),
    );
    await expect(buildStorage().remove('navidad-2026/abc')).resolves.toBeUndefined();
  });
});
