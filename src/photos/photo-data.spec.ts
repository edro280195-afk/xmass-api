import { BadRequestException } from '@nestjs/common';
import { decodeImageDataUrl } from './photo-data.js';

const jpeg = `data:image/jpeg;base64,${Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]).toString('base64')}`;

describe('decodeImageDataUrl', () => {
  it('acepta una imagen válida', () => {
    expect(decodeImageDataUrl(jpeg, 1000).mimeType).toBe('image/jpeg');
  });

  it('rechaza algo que dice ser imagen pero no lo es', () => {
    const fake = `data:image/jpeg;base64,${Buffer.from('<script>').toString('base64')}`;
    expect(() => decodeImageDataUrl(fake, 1000)).toThrow(BadRequestException);
  });

  it('rechaza formatos no permitidos y archivos pesados', () => {
    expect(() => decodeImageDataUrl('data:image/svg+xml;base64,PHN2Zz4=', 1000)).toThrow(
      BadRequestException,
    );
    expect(() => decodeImageDataUrl(jpeg, 3)).toThrow(BadRequestException);
    expect(() => decodeImageDataUrl(undefined, 1000)).toThrow(BadRequestException);
  });
});
