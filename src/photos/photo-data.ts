import { BadRequestException } from '@nestjs/common';

export interface DecodedImage {
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  base64: string;
  byteLength: number;
}

const DATA_URL_PATTERN = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/;

function hasMatchingSignature(mimeType: string, bytes: Buffer): boolean {
  if (mimeType === 'image/jpeg') {
    return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  }
  if (mimeType === 'image/png') {
    return bytes.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  }
  return (
    bytes.subarray(0, 4).toString('ascii') === 'RIFF' &&
    bytes.subarray(8, 12).toString('ascii') === 'WEBP'
  );
}

/** Valida que lo que llega sea de verdad una imagen y no pese de más. */
export function decodeImageDataUrl(dataUrl: unknown, maxBytes: number): DecodedImage {
  const match = typeof dataUrl === 'string' ? DATA_URL_PATTERN.exec(dataUrl) : null;
  if (!match) {
    throw new BadRequestException('Sube una foto en formato JPG, PNG o WEBP');
  }

  const [, mimeType, base64] = match;
  const bytes = Buffer.from(base64, 'base64');

  if (bytes.length > maxBytes) {
    throw new BadRequestException('La foto es demasiado pesada. Intenta con otra.');
  }
  if (!hasMatchingSignature(mimeType, bytes)) {
    throw new BadRequestException('El archivo no parece ser una imagen válida');
  }

  return {
    mimeType: mimeType as DecodedImage['mimeType'],
    base64,
    byteLength: bytes.length,
  };
}
