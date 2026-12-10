import { generateInviteCode, inviteCodesMatch } from './invite-code.js';

describe('código de invitación', () => {
  it('genera seis caracteres fáciles de dictar', () => {
    for (let i = 0; i < 50; i++) {
      expect(generateInviteCode()).toMatch(/^[A-HJKMNP-Z2-9]{6}$/);
    }
  });

  it('acepta minúsculas, espacios y guiones', () => {
    expect(inviteCodesMatch(' abc-234 ', 'ABC234')).toBe(true);
  });

  it('rechaza códigos distintos, vacíos o cuando no hay uno configurado', () => {
    expect(inviteCodesMatch('ABC235', 'ABC234')).toBe(false);
    expect(inviteCodesMatch('', '')).toBe(false);
    expect(inviteCodesMatch('ABC234', null)).toBe(false);
    expect(inviteCodesMatch(undefined, 'ABC234')).toBe(false);
  });
});
