import type { TokenService } from '../auth/token.service.js';
import { wishlistItems } from '../db/schema.js';

/** Columnas para listar: sin la foto en sí, que pesa. */
export const WISH_COLUMNS = {
  id: wishlistItems.id,
  memberId: wishlistItems.memberId,
  title: wishlistItems.title,
  url: wishlistItems.url,
  price: wishlistItems.price,
  notes: wishlistItems.notes,
  imageUrl: wishlistItems.imageUrl,
  cloudUrl: wishlistItems.cloudUrl,
  photoMimeType: wishlistItems.photoMimeType,
};

export interface WishRow {
  id: string;
  memberId: string;
  title: string;
  url: string;
  price: string;
  notes: string;
  imageUrl: string;
  cloudUrl: string | null;
  photoMimeType: string | null;
}

export function toWishView(tokenService: TokenService, row: WishRow) {
  // La foto propia gana sobre la que trae el enlace de la tienda.
  const ownPhoto =
    row.cloudUrl ??
    (row.photoMimeType
      ? `/wishlist/photo/${row.id}?sig=${tokenService.signResource(`wish:${row.id}`)}`
      : null);

  return {
    id: row.id,
    memberId: row.memberId,
    title: row.title,
    url: row.url,
    price: row.price,
    notes: row.notes,
    imagePath: ownPhoto || row.imageUrl || null,
  };
}
