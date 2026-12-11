import { extractLinks, readPreview, titleFromUrl } from './link-reader.js';

describe('enlaces de la lista de regalos', () => {
  it('saca los enlaces de un texto compartido desde la tienda', () => {
    const text =
      'Mira esto: https://a.co/d/abc123. Y esto otro (www.mercadolibre.com.mx/x/p/MLM1)';
    expect(extractLinks(text)).toEqual([
      'https://a.co/d/abc123',
      'https://www.mercadolibre.com.mx/x/p/MLM1',
    ]);
  });

  it('adivina el nombre por el enlace de Mercado Libre y de Amazon', () => {
    expect(
      titleFromUrl(
        'https://articulo.mercadolibre.com.mx/MLM-123456789-audifonos-sony-inalambricos-_JM',
      ),
    ).toBe('Audifonos sony inalambricos');
    expect(
      titleFromUrl('https://www.amazon.com.mx/Sony-Aud%C3%ADfonos-Inal%C3%A1mbricos/dp/B0BS1QCF'),
    ).toBe('Sony Audífonos Inalámbricos');
    expect(titleFromUrl('https://a.co/d/abc123')).toBe('Algo de Amazon');
  });

  it('toma nombre, foto y precio de la página', () => {
    const html = `
      <meta property="og:title" content="Termo de acero 1&#x20;litro | Mercado Libre">
      <meta property="og:image" content="http://http2.mlstatic.com/termo.jpg">
      <meta property="product:price:amount" content="499.5">`;
    expect(readPreview(html, 'https://www.mercadolibre.com.mx/p/MLM1')).toEqual({
      title: 'Termo de acero 1 litro',
      imageUrl: 'https://http2.mlstatic.com/termo.jpg',
      price: '$499.5',
    });
  });

  it('si la tienda manda a verificar la cuenta, conserva el nombre del enlace', () => {
    expect(
      readPreview(
        '<title>Account verification</title>',
        'https://www.mercadolibre.com.mx/gz/account-verification',
        'https://www.mercadolibre.com.mx/apple-airpods-pro-2/p/MLM1019983103',
      ).title,
    ).toBe('Apple airpods pro 2');
  });

  it('si la tienda pide demostrar que no es un robot, usa el enlace', () => {
    const html = '<title>Robot Check</title><meta property="og:image" content="/logo.png">';
    expect(readPreview(html, 'https://www.amazon.com.mx/Lampara-De-Noche/dp/B01')).toEqual({
      title: 'Lampara De Noche',
      imageUrl: '',
      price: '',
    });
  });
});
