/** Recorta y limita un texto que llega del celular. Lo que no sea texto queda vacío. */
export function cleanText(value: unknown, maxLength: number): string {
  return typeof value === 'string' ? value.trim().slice(0, maxLength).trim() : '';
}

/**
 * Solo enlaces web seguros. Lo que se guarda termina en un <a>, <img> o <audio>,
 * así que un "javascript:" no puede pasar.
 */
export function cleanHttpsUrl(value: unknown, maxLength = 2000): string {
  const text = cleanText(value, maxLength);
  if (!text) return '';
  try {
    return new URL(text).protocol === 'https:' ? text : '';
  } catch {
    return '';
  }
}

const FAMILY_TITLES = /^(abuel[oa]|t[ií][oa]|do[ñn]a?|pap[aá]|mam[aá]|don)$/i;

/** "Marta López" es "Marta", pero "Abuela Lupe" se queda completa. */
export function shortName(fullName: string): string {
  const [first = '', second = ''] = fullName.trim().split(/\s+/);
  return second && FAMILY_TITLES.test(first) ? `${first} ${second}` : first;
}
