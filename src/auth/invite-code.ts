import crypto from 'node:crypto';

// Sin 0/O ni 1/I/L para que se pueda dictar por teléfono sin confusiones.
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
/** Con muchas familias usando la app, ocho caracteres hacen imposible atinarle a una. */
const CODE_LENGTH = 8;
const MAX_INPUT_LENGTH = 16;

export function generateInviteCode(): string {
  let code = '';
  for (let i = 0; i < CODE_LENGTH; i++) {
    code += CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)];
  }
  return code;
}

/** Acepta el código con espacios, guiones o minúsculas, como llegue del teclado. */
export function normalizeInviteCode(raw: string | undefined | null): string {
  return (raw ?? '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, MAX_INPUT_LENGTH);
}
