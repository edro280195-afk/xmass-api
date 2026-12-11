import { shortName } from '../common/text.js';
import { COUNTDOWN_LINES, FACTS, JOKES } from './christmas-content.js';

export interface PushMessage {
  title: string;
  body: string;
  /** Pantalla que se abre al tocar el aviso. */
  url: string;
  /** Un aviso nuevo del mismo tema reemplaza al anterior en vez de amontonarse. */
  tag: string;
}

export type ShoppingVerb = 'added' | 'claimed' | 'released' | 'bought';

export interface ShoppingChange {
  actorId: string;
  verb: ShoppingVerb;
  item: string;
}

export interface AttendanceChange {
  actorId: string;
  going: boolean;
  person: string;
}

/** "Hielo, Tamales y 3 más". */
function listSome(names: string[], max = 3): string {
  if (names.length > max) return `${names.slice(0, max).join(', ')} y ${names.length - max} más`;
  if (names.length < 2) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} y ${names.at(-1)}`;
}

export function shoppingMessage(
  changes: ShoppingChange[],
  nameOf: (memberId: string) => string,
): PushMessage {
  const phrases: Record<ShoppingVerb, string> = {
    added: 'anotó',
    claimed: 'va a llevar',
    released: 'ya no puede llevar',
    bought: 'ya compró',
  };
  // Se junta por persona y por lo que hizo.
  const groups = new Map<string, { actorId: string; verb: ShoppingVerb; items: Set<string> }>();
  for (const { actorId, verb, item } of changes) {
    const key = `${actorId}:${verb}`;
    const group = groups.get(key) ?? { actorId, verb, items: new Set<string>() };
    group.items.add(item);
    groups.set(key, group);
  }
  const lines = [...groups.values()].map(
    ({ actorId, verb, items }) =>
      `${shortName(nameOf(actorId))} ${phrases[verb]}: ${listSome([...items])}`,
  );
  return {
    title: 'La lista de compras',
    body: lines.length > 3 ? `${lines.slice(0, 3).join('\n')}\ny hay más cambios` : lines.join('\n'),
    url: '/compras',
    tag: 'compras',
  };
}

export function attendanceMessage(changes: AttendanceChange[]): PushMessage {
  // Si alguien cambió de opinión, solo cuenta lo último.
  const latest = new Map(changes.map((c) => [c.person, c.going]));
  const going = [...latest].filter(([, yes]) => yes).map(([name]) => shortName(name));
  const missing = [...latest].filter(([, yes]) => !yes).map(([name]) => shortName(name));

  const lines: string[] = [];
  if (going.length === 1) lines.push(`${going[0]} confirmó que sí va.`);
  if (going.length > 1) lines.push(`Confirmaron que van: ${listSome(going, 4)}.`);
  if (missing.length === 1) lines.push(`${missing[0]} no va a poder ir.`);
  if (missing.length > 1) lines.push(`No van a poder ir: ${listSome(missing, 4)}.`);
  return {
    title: going.length > 0 ? '¡Se va juntando la familia!' : 'Cambio en los invitados',
    body: lines.join('\n'),
    url: '/',
    tag: 'asistencia',
  };
}

export function drawMessage(): PushMessage {
  return {
    title: 'Ya se hizo el sorteo',
    body: 'Entra y abre tu regalo para ver a quién le das.',
    url: '/intercambio',
    tag: 'sorteo',
  };
}

export function announcementMessage(title: string, content: string): PushMessage {
  return { title: title.slice(0, 80), body: content.slice(0, 160), url: '/', tag: 'anuncio' };
}

const ZONE = 'America/Matamoros';
const DAY_MS = 86_400_000;

/** Fecha y hora como se ven en Nuevo Laredo. */
export function localTime(date: Date): { day: string; hour: number } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((p) => p.type === type)?.value ?? '';
  return { day: `${part('year')}-${part('month')}-${part('day')}`, hour: Number(part('hour')) };
}

function hash(text: string): number {
  let value = 0;
  for (const char of text) value = (value * 31 + char.charCodeAt(0)) >>> 0;
  return value;
}

export const FIRST_SURPRISE_HOUR = 11;
export const LAST_SURPRISE_HOUR = 20;

/** Cada día toca a una hora distinta, entre las 11 de la mañana y las 7 de la tarde. */
export function surpriseHour(day: string): number {
  return FIRST_SURPRISE_HOUR + (hash(`hora-${day}`) % 9);
}

/**
 * El aviso sorpresa de hoy para una celebración: cuenta regresiva, chiste o dato.
 * Se van turnando para no repetir. Después de la fiesta ya no manda nada.
 */
export function surpriseMessage(
  event: { id: string; title: string; eventDate: Date },
  now: Date,
): PushMessage | null {
  const dayNumber = (date: Date) => Date.parse(localTime(date).day) / DAY_MS;
  const today = dayNumber(now);
  const daysLeft = dayNumber(event.eventDate) - today;
  if (daysLeft < 0) return null;
  if (daysLeft === 0) {
    return {
      title: '¡Hoy es el día!',
      body: `Hoy es ${event.title}. Nos vemos al rato.`,
      url: '/',
      tag: 'sorpresa',
    };
  }

  const turn = today + hash(event.id);
  const round = Math.floor(turn / 3);
  const pick = <T>(list: T[]) => list[round % list.length];

  if (turn % 3 === 0) {
    const line = pick(COUNTDOWN_LINES);
    return {
      title: daysLeft === 1 ? '¡La fiesta es mañana!' : `Faltan ${daysLeft} días para la fiesta`,
      body: line.body,
      url: line.url,
      tag: 'sorpresa',
    };
  }
  if (turn % 3 === 1) {
    return { title: 'Chiste navideño', body: pick(JOKES), url: '/', tag: 'sorpresa' };
  }
  return { title: '¿Sabías que...?', body: pick(FACTS), url: '/', tag: 'sorpresa' };
}

/** Los únicos servidores a los que mandamos avisos: los de cada navegador. */
const PUSH_HOSTS = [
  /^fcm\.googleapis\.com$/,
  /^android\.googleapis\.com$/,
  /\.push\.services\.mozilla\.com$/,
  /\.notify\.windows\.com$/,
  /\.push\.apple\.com$/,
];

export function isPushEndpoint(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      url.protocol === 'https:' && !url.port && PUSH_HOSTS.some((host) => host.test(url.hostname))
    );
  } catch {
    return false;
  }
}
