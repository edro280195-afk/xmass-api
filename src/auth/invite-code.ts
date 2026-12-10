import crypto from 'node:crypto';

// Sin 0/O ni 1/I/L para que se pueda dictar por teléfono sin confusiones.
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 6;

export function generateInviteCode(): string {
  let code = '';
  for (let i = 0; i < CODE_LENGTH; i++) {
    code += CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)];
  }
  return code;
}

/** Acepta el código con espacios, guiones o minúsculas, como llegue del teclado. */
export function normalizeInviteCode(raw: string | undefined | null): string {
  return (raw ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function inviteCodesMatch(
  received: string | undefined | null,
  expected: string | undefined | null,
): boolean {
  const left = Buffer.from(normalizeInviteCode(received));
  const right = Buffer.from(normalizeInviteCode(expected));
  return right.length > 0 && left.length === right.length && crypto.timingSafeEqual(left, right);
}

const OFF_VALUES = new Set(['false', '0', 'no', 'off']);

/**
 * El código de invitación se exige salvo que INVITE_REQUIRED diga lo contrario
 * (false, 0, no u off). Sin la variable, la API sigue cerrada: es lo más seguro.
 */
export function isInviteRequired(env: Record<string, string | undefined> = process.env): boolean {
  return !OFF_VALUES.has((env.INVITE_REQUIRED ?? '').trim().toLowerCase());
}
