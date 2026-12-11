/** Lee lo que se puede saber de un regalo a partir de su enlace o de su página. */
export interface LinkPreview {
  title: string;
  imageUrl: string;
  price: string;
}

const MAX_TITLE = 140;

/** Páginas que contestan "demuestra que no eres un robot" en vez del producto. */
const BLOCKED_TITLE =
  /^(robot check|bot or not|just a moment|access denied|account verification|verificaci[oó]n|attention required|captcha|page not found|403|404|error\b|sorry|lo sentimos|verifica que|inicia sesi[oó]n)/i;
const STORE_ONLY_TITLE =
  /^(amazon(\.com)?(\.mx)?|mercado ?libre( m[eé]xico)?|liverpool|walmart|shein|temu|aliexpress)$/i;

/** Saca los enlaces de un texto pegado, como el que arma el botón "Compartir". */
export function extractLinks(text: string): string[] {
  const found = text.match(/(?:https?:\/\/|www\.)[^\s<>"']+/gi) ?? [];
  const links = found
    .map((link) => link.replace(/[).,;:!?\]]+$/, ''))
    .map((link) => (link.toLowerCase().startsWith('www.') ? `https://${link}` : link));
  return [...new Set(links)];
}

export function storeName(hostname: string): string {
  const host = hostname.replace(/^www\./, '').toLowerCase();
  if (/(^|\.)amazon\.|^a\.co$|^amzn\./.test(host)) return 'Amazon';
  if (/mercadoli(b|v)re\.|^meli\.la$/.test(host)) return 'Mercado Libre';
  return host;
}

/** Cuando la tienda no deja leer su página, el enlace suele traer el nombre. */
export function titleFromUrl(link: string): string {
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    return 'Algo que vi en internet';
  }

  const words = url.pathname
    .split('/')
    .map((segment) => {
      try {
        return decodeURIComponent(segment);
      } catch {
        return segment;
      }
    })
    .map((segment) =>
      segment
        .replace(/^ML[A-Z]-?\d+-/i, '')
        .replace(/_JM.*$/i, '')
        .replace(/\.(html?|aspx|php)$/i, ''),
    )
    .map((segment) => segment.split(/[-_+\s]+/).filter(Boolean))
    // La parte que describe el producto es la que tiene varias palabras.
    .filter((parts) => parts.filter((part) => /\p{L}{3,}/u.test(part)).length >= 2)
    .sort((a, b) => b.length - a.length)[0];

  if (!words) return `Algo de ${storeName(url.hostname)}`;
  const text = words.join(' ').slice(0, MAX_TITLE);
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function decodeEntities(text: string): string {
  const named: Record<string, string> = {
    amp: '&',
    lt: '<',
    gt: '>',
    quot: '"',
    apos: "'",
    nbsp: ' ',
    aacute: 'á',
    eacute: 'é',
    iacute: 'í',
    oacute: 'ó',
    uacute: 'ú',
    ntilde: 'ñ',
  };
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, entity: string) => {
    if (entity[0] !== '#') return named[entity.toLowerCase()] ?? whole;
    const isHex = entity[1].toLowerCase() === 'x';
    const code = Number.parseInt(entity.slice(isHex ? 2 : 1), isHex ? 16 : 10);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });
}

function attribute(tag: string, name: string): string {
  const match = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i').exec(tag);
  return match?.[1] ?? match?.[2] ?? '';
}

function metaContent(html: string, keys: string[]): string {
  const tags = html.match(/<meta\s[^>]*>/gi) ?? [];
  for (const key of keys) {
    for (const tag of tags) {
      const name =
        attribute(tag, 'property') || attribute(tag, 'name') || attribute(tag, 'itemprop');
      const content = attribute(tag, 'content');
      if (name.toLowerCase() === key && content) return decodeEntities(content).trim();
    }
  }
  return '';
}

function tidyTitle(raw: string): string {
  return decodeEntities(raw)
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^amazon(\.com)?(\.mx)?\s*:\s*/i, '')
    .replace(/\s*[|:\-–]\s*(amazon(\.com)?(\.mx)?|mercado ?libre|walmart|liverpool)[^|]*$/i, '')
    .slice(0, MAX_TITLE)
    .trim();
}

function pageTitle(html: string): string {
  // Amazon no usa las etiquetas comunes: el nombre va en su propio elemento.
  const amazon = /id=["']productTitle["'][^>]*>([^<]{2,400})</i.exec(html)?.[1];
  return (
    metaContent(html, ['og:title', 'twitter:title']) ||
    amazon ||
    /<title[^>]*>([^<]{1,400})<\/title>/i.exec(html)?.[1] ||
    ''
  );
}

function pageImage(html: string, pageUrl: string): string {
  const raw =
    metaContent(html, ['og:image:secure_url', 'og:image', 'twitter:image']) ||
    /data-old-hires=["'](https:[^"']+)["']/i.exec(html)?.[1] ||
    /"hiRes"\s*:\s*"(https:[^"]+)"/.exec(html)?.[1] ||
    '';
  if (!raw) return '';
  try {
    const url = new URL(raw, pageUrl);
    if (url.protocol === 'http:') url.protocol = 'https:';
    return url.protocol === 'https:' && url.href.length <= 2000 ? url.href : '';
  } catch {
    return '';
  }
}

function pagePrice(html: string): string {
  const amount =
    metaContent(html, ['product:price:amount', 'og:price:amount', 'price']) ||
    /"price"\s*:\s*"?(\d{1,9}(?:\.\d{1,2})?)"?\s*[,}]/.exec(html)?.[1] ||
    '';
  const value = Number(amount.replace(/,/g, ''));
  if (!Number.isFinite(value) || value <= 0) return '';

  const currency =
    metaContent(html, ['product:price:currency', 'og:price:currency', 'pricecurrency']) ||
    /"priceCurrency"\s*:\s*"([A-Z]{3})"/.exec(html)?.[1] ||
    '';
  const text = `$${value.toLocaleString('es-MX', { maximumFractionDigits: 2 })}`;
  return currency && currency !== 'MXN' ? `${text} ${currency}` : text;
}

/**
 * El enlace que pegaron suele describir el producto; si es un enlace corto,
 * sirve mejor la dirección a la que llevó.
 */
function fallbackTitle(link: string, pageUrl: string): string {
  const descriptive = [link, pageUrl]
    .map(titleFromUrl)
    .find((title) => !title.startsWith('Algo de ') && !BLOCKED_TITLE.test(title));
  return descriptive ?? titleFromUrl(link);
}

export function readPreview(html: string, pageUrl: string, link = pageUrl): LinkPreview {
  const title = tidyTitle(pageTitle(html));
  // Si es una página de bloqueo, su foto y su precio tampoco son del producto.
  if (!title || BLOCKED_TITLE.test(title) || STORE_ONLY_TITLE.test(title)) {
    return { title: fallbackTitle(link, pageUrl), imageUrl: '', price: '' };
  }
  return { title, imageUrl: pageImage(html, pageUrl), price: pagePrice(html) };
}
