// Dish photos are made in the browser before upload: a large version and a
// square thumbnail, both JPEG. The photo is always drawn again, also when the
// file is small, because a phone photo can carry the place where it was taken
// and a fresh drawing keeps only the pixels.

import { LIMITS } from "../../shared/rules";
import { asFile } from "./paste";

/** Longest side of the large version. */
const FULL_SIDE = 1600;
/** Side of the square thumbnail (four times the plate, for sharp screens). */
const THUMB_SIDE = 224;
/** Tried in order until the large version fits the upload limit. */
const FULL_QUALITIES = [0.85, 0.75, 0.6, 0.45];
const THUMB_QUALITY = 0.82;

/** Accepts any image; no `capture`, so phones offer both camera and gallery. */
export const PHOTO_ACCEPT = "image/*";

export interface PreparedPhoto {
  full: Blob;
  thumb: Blob;
}

function draw(bitmap: ImageBitmap, width: number, height: number, sx = 0, sy = 0, sw = bitmap.width, sh = bitmap.height) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("no canvas");
  // JPEG has no transparency: put transparent areas on white.
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, width, height);
  context.imageSmoothingQuality = "high";
  context.drawImage(bitmap, sx, sy, sw, sh, 0, 0, width, height);
  return canvas;
}

function toJpeg(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("no blob"))), "image/jpeg", quality);
  });
}

/**
 * Both sizes of a chosen photo, turned the way the camera held it. Null when
 * the browser cannot read the file (for example a HEIC photo outside Safari).
 */
export async function preparePhoto(file: Blob): Promise<PreparedPhoto | null> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    return null;
  }
  try {
    const { width, height } = bitmap;
    if (width === 0 || height === 0) return null;

    const scale = Math.min(1, FULL_SIDE / Math.max(width, height));
    const large = draw(bitmap, Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale)));
    let full: Blob | null = null;
    for (const quality of FULL_QUALITIES) {
      full = await toJpeg(large, quality);
      if (full.size <= LIMITS.photoBytes) break;
    }

    // Centre crop to a square, like the plate shows it.
    const side = Math.min(width, height);
    const square = draw(bitmap, THUMB_SIDE, THUMB_SIDE, (width - side) / 2, (height - side) / 2, side, side);
    const thumb = await toJpeg(square, THUMB_QUALITY);

    if (!full || full.size > LIMITS.photoBytes || thumb.size > LIMITS.thumbBytes) return null;
    return { full, thumb };
  } catch {
    return null;
  } finally {
    bitmap.close();
  }
}

/** A stored photo drawn again with its longest side at most `side`, for a file that has to stay small. */
export async function redrawPhoto(photo: Blob, side: number): Promise<Blob> {
  const bitmap = await createImageBitmap(photo);
  try {
    const scale = Math.min(1, side / Math.max(bitmap.width, bitmap.height));
    const canvas = draw(bitmap, Math.max(1, Math.round(bitmap.width * scale)), Math.max(1, Math.round(bitmap.height * scale)));
    return await toJpeg(canvas, FULL_QUALITIES[1]!);
  } finally {
    bitmap.close();
  }
}

/** The multipart body of a photo upload. */
export function photoForm(photo: PreparedPhoto): FormData {
  const form = new FormData();
  form.append("full", photo.full, "photo.jpg");
  form.append("thumb", photo.thumb, "thumb.jpg");
  return form;
}

/** Where a party's photo is served, large or as the plate thumbnail. */
export function photoUrl(partyId: string, photoId: string, size: "full" | "thumb"): string {
  const path = `/api/parties/${encodeURIComponent(partyId)}/photos/${encodeURIComponent(photoId)}`;
  return size === "thumb" ? `${path}/thumb` : path;
}

// ---------- photos from the clipboard ----------

const TEXT_INPUTS = new Set(["text", "search", "url", "email", "tel", "password", "number"]);

/** Whether a paste on this element would type text into it. */
export function isTextField(target: EventTarget | null): boolean {
  if (target instanceof HTMLTextAreaElement) return true;
  if (target instanceof HTMLInputElement) return TEXT_INPUTS.has(target.type);
  return target instanceof HTMLElement && target.isContentEditable;
}

/** Whether this browser lets a button read images from the clipboard. */
export function canReadClipboard(): boolean {
  return typeof navigator !== "undefined" && typeof navigator.clipboard?.read === "function";
}

/**
 * Reads an image from the clipboard after a button press. The browser may ask
 * for permission first. "empty": no image there; "denied": not allowed.
 */
export async function readClipboardImage(): Promise<File | "empty" | "denied"> {
  try {
    for (const item of await navigator.clipboard.read()) {
      const type = item.types.find((candidate) => candidate.startsWith("image/"));
      if (type) return asFile(await item.getType(type));
    }
    return "empty";
  } catch (error) {
    return error instanceof DOMException && error.name === "NotAllowedError" ? "denied" : "empty";
  }
}
