import { generateInviteCode, normalizeInviteCode } from './invite-code.js';

describe('código de invitación', () => {
  it('genera ocho caracteres fáciles de dictar', () => {
    for (let i = 0; i < 50; i++) {
      expect(generateInviteCode()).toMatch(/^[A-HJKMNP-Z2-9]{8}$/);
    }
  });

  it('acepta minúsculas, espacios y guiones', () => {
    expect(normalizeInviteCode(' abcd-2345 ')).toBe('ABCD2345');
  });

  it('un valor vacío queda vacío', () => {
    expect(normalizeInviteCode(undefined)).toBe('');
    expect(normalizeInviteCode(' - ')).toBe('');
  });
});
