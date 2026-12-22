// Picking the picture out of a paste. Only the picture itself is ever used: a
// web address on the clipboard is text like any other, and nothing is fetched
// from other sites. No DOM types here, so the tests can use it.

/** The parts of a paste's clipboard data that are read here. */
export interface PasteData {
  readonly files: ArrayLike<File>;
  getData(format: string): string;
}

export function asFile(blob: Blob): File {
  return blob instanceof File ? blob : new File([blob], "pasted-image", { type: blob.type });
}

/**
 * The image a paste (Ctrl+V / Cmd+V) should set as the photo, or null to let
 * the paste go on as usual. In a text field, text on the clipboard wins.
 */
export function pastedImage(data: PasteData | null, inTextField: boolean): File | null {
  if (!data) return null;
  if (inTextField && data.getData("text/plain").trim() !== "") return null;
  const image = Array.from(data.files).find((file) => file.type.startsWith("image/"));
  return image ? asFile(image) : null;
}
