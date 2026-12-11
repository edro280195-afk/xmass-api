/** Servicios donde una familia puede tener armada su propia lista. */
const MUSIC_HOSTS = [
  'open.spotify.com',
  'spotify.link',
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'youtu.be',
  'music.apple.com',
  'deezer.com',
  'www.deezer.com',
];

/** Devuelve el enlace limpio, o null si no es de un servicio de música conocido. */
export function parseMusicLink(raw: string): string | null {
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' && MUSIC_HOSTS.includes(url.hostname) ? url.href : null;
  } catch {
    return null;
  }
}
