// Dish photos: the id lives on `party_dish.photo_id`, the files in R2. Every
// new photo gets a new id, so a key never changes content.

import { newId } from "../lib/crypto";

/** Ids from `newId`: 16 bytes in base64url. Anything else is never a photo. */
const PHOTO_ID = /^[A-Za-z0-9_-]{22}$/;

export type PhotoSize = "full" | "thumb";

export function photoKey(partyId: string, photoId: string, size: PhotoSize): string {
  return size === "thumb" ? `${partyId}/${photoId}-thumb` : `${partyId}/${photoId}`;
}

/** JPEG files start with FF D8 FF. The declared type and file name are never trusted. */
export function isJpeg(bytes: Uint8Array): boolean {
  return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
}

/** Stores both sizes under a new id and returns it. If one fails, neither stays. */
export async function storePhoto(bucket: R2Bucket, partyId: string, full: Uint8Array, thumb: Uint8Array): Promise<string> {
  const photoId = newId();
  const httpMetadata = { contentType: "image/jpeg" };
  try {
    await bucket.put(photoKey(partyId, photoId, "full"), full, { httpMetadata });
    await bucket.put(photoKey(partyId, photoId, "thumb"), thumb, { httpMetadata });
  } catch (error) {
    await deletePhotoFiles(bucket, partyId, photoId);
    throw error;
  }
  return photoId;
}

/** Deletes both files of a photo. A failure is logged, never thrown: the request it belongs to has succeeded. */
export async function deletePhotoFiles(bucket: R2Bucket, partyId: string, photoId: string | null): Promise<void> {
  if (!photoId) return;
  try {
    await bucket.delete([photoKey(partyId, photoId, "full"), photoKey(partyId, photoId, "thumb")]);
  } catch (error) {
    console.error("Photo cleanup failed", error instanceof Error ? error.name : "unknown");
  }
}

/**
 * Sets (or with null, removes) the photo of a live idea and returns the photo it
 * replaced. Read and write run in one batch, so two uploads at the same moment
 * each get back the photo they really replaced. Null when the idea is gone.
 */
export async function setIdeaPhoto(
  db: D1Database,
  partyId: string,
  ideaId: string,
  photoId: string | null,
  now: number,
): Promise<{ previous: string | null } | null> {
  const [before, update] = await db.batch([
    db.prepare("SELECT photo_id FROM party_dish WHERE id = ? AND party_id = ? AND deleted_at IS NULL").bind(ideaId, partyId),
    db
      .prepare("UPDATE party_dish SET photo_id = ?, updated_at = ? WHERE id = ? AND party_id = ? AND deleted_at IS NULL")
      .bind(photoId, now, ideaId, partyId),
  ]);
  if (update!.meta.changes === 0) return null;
  const row = before!.results[0] as { photo_id: string | null } | undefined;
  return { previous: row?.photo_id ?? null };
}

/** True when the photo belongs to a live idea of the party. */
export async function isLivePhoto(db: D1Database, partyId: string, photoId: string): Promise<boolean> {
  if (!PHOTO_ID.test(photoId)) return false;
  const row = await db
    .prepare("SELECT 1 AS yes FROM party_dish WHERE party_id = ? AND photo_id = ? AND deleted_at IS NULL")
    .bind(partyId, photoId)
    .first();
  return row !== null;
}
