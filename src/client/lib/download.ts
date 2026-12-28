import type { OwnRecipesExportResponse } from "../../shared/api";
import { api } from "./api";
import { brusselsParts } from "../../shared/dates";
import { redrawPhoto } from "./photo";
import { recipeFile } from "./recipeFile";
import { recipePhotoUrl } from "./recipes";

/** Longest side of a photo in the file, so many recipes stay a file a phone can handle. */
const PHOTO_SIDE = 1000;

function toDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error("unreadable"));
    reader.readAsDataURL(blob);
  });
}

async function photoData(recipeId: string, photoId: string): Promise<string> {
  const res = await fetch(recipePhotoUrl(recipeId, photoId, "full"), { credentials: "same-origin" });
  if (!res.ok) throw new Error(`photo ${res.status}`);
  return toDataUrl(await redrawPhoto(await res.blob(), PHOTO_SIDE));
}

function save(html: string, fileName: string) {
  const url = URL.createObjectURL(new Blob([html], { type: "text/html" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.append(link);
  link.click();
  link.remove();
  // Phones may ask first and read the file only then.
  window.setTimeout(() => URL.revokeObjectURL(url), 5 * 60_000);
}

/**
 * Makes one file of all my recipes and lets the browser save it. Photos load
 * one by one. Returns the names of the recipes whose photo is not in the file.
 */
export async function downloadRecipes(owner: string, onProgress: (done: number, total: number) => void): Promise<string[]> {
  const { recipes } = await api<OwnRecipesExportResponse>("/api/recipes/export");
  const photos = new Map<string, string>();
  const missing: string[] = [];
  for (const [index, recipe] of recipes.entries()) {
    onProgress(index + 1, recipes.length);
    if (!recipe.photoId) continue;
    try {
      photos.set(recipe.id, await photoData(recipe.id, recipe.photoId));
    } catch {
      missing.push(recipe.name);
    }
  }
  const now = Date.now();
  const { date } = brusselsParts(now);
  save(recipeFile(recipes, photos, owner, date, now), `handa-recipes-${date}.html`);
  return missing;
}
