// Photos going in and out, the same for dishes and recipes. Who may do so is
// decided by the routes.

import type { Context } from "hono";
import { LIMITS } from "../../shared/rules";
import { apiError } from "../lib/http";
import * as photos from "../store/photos";

/** Room for the multipart boundaries and headers around the two files. */
const UPLOAD_OVERHEAD_BYTES = 64 * 1024;

/**
 * The two JPEG files of a photo upload (`full` and `thumb`), checked for size
 * and, from their first bytes, for type.
 */
export async function readPhotoUpload(c: Context): Promise<{ full: Uint8Array; thumb: Uint8Array } | Response> {
  const declared = Number(c.req.header("Content-Length"));
  if (Number.isFinite(declared) && declared > LIMITS.photoBytes + LIMITS.thumbBytes + UPLOAD_OVERHEAD_BYTES) {
    return apiError(c, 413, "photo_too_large");
  }
  let form: FormData;
  try {
    form = await c.req.formData();
  } catch {
    return apiError(c, 400, "invalid_input");
  }
  const full = form.get("full");
  const thumb = form.get("thumb");
  if (!(full instanceof File) || !(thumb instanceof File) || full.size === 0 || thumb.size === 0) {
    return apiError(c, 400, "invalid_input");
  }
  if (full.size > LIMITS.photoBytes || thumb.size > LIMITS.thumbBytes) return apiError(c, 413, "photo_too_large");
  const files = { full: new Uint8Array(await full.arrayBuffer()), thumb: new Uint8Array(await thumb.arrayBuffer()) };
  if (!photos.isJpeg(files.full) || !photos.isJpeg(files.thumb)) return apiError(c, 415, "photo_type");
  return files;
}

/** One stored photo file, or 404. Call it only after checking that this person may see it. */
export async function photoResponse(
  c: Context,
  bucket: R2Bucket,
  folder: string,
  photoId: string,
  size: photos.PhotoSize,
): Promise<Response> {
  const object = await bucket.get(photos.photoKey(folder, photoId, size));
  if (!object) return apiError(c, 404, "not_found");
  return c.body(object.body, 200, {
    "Content-Type": "image/jpeg",
    // A photo id never changes content: a new photo gets a new id.
    "Cache-Control": "private, max-age=604800, immutable",
    "X-Content-Type-Options": "nosniff",
    ETag: object.httpEtag,
  });
}
