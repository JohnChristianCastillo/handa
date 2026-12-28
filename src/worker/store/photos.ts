// Photo files in R2, in a folder per party (dish photos, with the id on
// `party_dish.photo_id`) or per recipe (`own_recipe.photo_id`). Every new photo
// gets a new id, so a key never changes content.

import { newId } from "../lib/crypto";

/** Ids from `newId`: 16 bytes in base64url. Anything else is never a photo. */
const PHOTO_ID = /^[A-Za-z0-9_-]{22}$/;

export type PhotoSize = "full" | "thumb";

/** Where the photos of a person's own recipe live. Dish photos use the party id as their folder. */
export function recipeFolder(recipeId: string): string {
  return `recipes/${recipeId}`;
}

export function photoKey(folder: string, photoId: string, size: PhotoSize): string {
  return size === "thumb" ? `${folder}/${photoId}-thumb` : `${folder}/${photoId}`;
}

/** JPEG files start with FF D8 FF. The declared type and file name are never trusted. */
export function isJpeg(bytes: Uint8Array): boolean {
  return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
}

/** Stores both sizes under a new id and returns it. If one fails, neither stays. */
export async function storePhoto(bucket: R2Bucket, folder: string, full: Uint8Array, thumb: Uint8Array): Promise<string> {
  const photoId = newId();
  const httpMetadata = { contentType: "image/jpeg" };
  try {
    await bucket.put(photoKey(folder, photoId, "full"), full, { httpMetadata });
    await bucket.put(photoKey(folder, photoId, "thumb"), thumb, { httpMetadata });
  } catch (error) {
    await deletePhotoFiles(bucket, folder, photoId);
    throw error;
  }
  return photoId;
}

/** Copies a photo to another folder under a new id. Null when there is none, or its files are gone. */
export async function copyPhoto(bucket: R2Bucket, from: string, photoId: string | null, to: string): Promise<string | null> {
  if (!photoId) return null;
  const [full, thumb] = await Promise.all([
    bucket.get(photoKey(from, photoId, "full")),
    bucket.get(photoKey(from, photoId, "thumb")),
  ]);
  if (!full || !thumb) return null;
  return storePhoto(bucket, to, new Uint8Array(await full.arrayBuffer()), new Uint8Array(await thumb.arrayBuffer()));
}

/** Like copyPhoto, for a copy that goes on without its photo when that fails. The failure is logged. */
export async function tryCopyPhoto(
  bucket: R2Bucket,
  from: string,
  photoId: string | null,
  to: string,
): Promise<{ photoId: string | null; failed: boolean }> {
  try {
    const copied = await copyPhoto(bucket, from, photoId, to);
    return { photoId: copied, failed: photoId !== null && copied === null };
  } catch (error) {
    console.error("Photo copy failed", error instanceof Error ? error.name : "unknown");
    return { photoId: null, failed: true };
  }
}

/** Deletes both files of a photo. A failure is logged, never thrown: the request it belongs to has succeeded. */
export async function deletePhotoFiles(bucket: R2Bucket, folder: string, photoId: string | null): Promise<void> {
  if (!photoId) return;
  try {
    await bucket.delete([photoKey(folder, photoId, "full"), photoKey(folder, photoId, "thumb")]);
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
