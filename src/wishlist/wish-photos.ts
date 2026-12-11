import { and, inArray, isNotNull } from 'drizzle-orm';
import type { DatabaseService } from '../db/database.service.js';
import { wishlistItems } from '../db/schema.js';
import type { CloudPhotoStorage } from '../photos/cloud-storage.js';

/** Antes de borrar personas, quita de la nube las fotos de sus listas. */
export async function removeWishPhotos(
  dbService: DatabaseService,
  cloud: CloudPhotoStorage,
  memberIds: string[],
): Promise<void> {
  if (memberIds.length === 0) return;
  const rows = await dbService.db
    .select({ cloudId: wishlistItems.cloudId })
    .from(wishlistItems)
    .where(and(inArray(wishlistItems.memberId, memberIds), isNotNull(wishlistItems.cloudId)));

  for (const row of rows) {
    // Si la nube falla, no impedimos borrar a la persona.
    if (row.cloudId) await cloud.remove(row.cloudId).catch(() => undefined);
  }
}
