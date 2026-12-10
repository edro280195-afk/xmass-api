import type { TokenService } from '../auth/token.service.js';

export type PhotoVariant = 'image' | 'thumb';

/**
 * Ruta firmada de una foto, relativa a la raíz del API. Las etiquetas <img>
 * no pueden mandar la sesión, así que la firma es lo que autoriza verla.
 */
export function photoPath(
  tokenService: TokenService,
  photoId: string,
  variant: PhotoVariant,
): string {
  return `/photos/${photoId}/${variant}?sig=${tokenService.signResource(`photo:${photoId}`)}`;
}
