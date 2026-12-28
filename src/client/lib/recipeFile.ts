// "Download my recipes": one HTML page that opens in any browser without Handa
// and without a connection. Only builds the text; fetching the photos and
// saving the file is in download.ts. No DOM types, so the tests can use it.

import type { OwnRecipe } from "../../shared/api";
import { t } from "../i18n";

/** Raise this when the shape of the JSON inside the file changes. */
export const FILE_VERSION = 1;

/** Copied from the Everyday theme, because the file cannot load it; a test keeps them equal. */
export const FILE_COLOURS = { surface: "#ffffff", ink: "#17243f", inkMuted: "#4f5b70", line: "#d5dce8", primary: "#1e3fa0" };

const STYLES = `
body { margin: 0 auto; max-width: 42rem; padding: 1.5rem 1rem 3rem; background: ${FILE_COLOURS.surface}; color: ${FILE_COLOURS.ink}; font: 1.0625rem/1.5 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; overflow-wrap: anywhere; }
h1, h2, h3 { line-height: 1.2; }
h2 { margin: 0; font-size: 1.6rem; }
h3 { margin: 1.25rem 0 0.5rem; font-size: 1.1rem; }
a { color: ${FILE_COLOURS.primary}; }
.quiet { margin: 0.25rem 0 0; color: ${FILE_COLOURS.inkMuted}; }
.recipe { margin-top: 2.5rem; border-top: 1px solid ${FILE_COLOURS.line}; padding-top: 2rem; }
.recipe img { display: block; max-width: 100%; max-height: 24rem; margin-top: 1rem; border-radius: 0.6rem; }
.names li { padding: 0.2rem 0; }
.ingredients { margin: 0; padding: 0; list-style: none; }
.ingredients li { padding: 0.2rem 0; }
.text { margin: 0; white-space: pre-wrap; }
@media print {
  body { max-width: none; padding: 0; font-size: 11pt; }
  .recipe { break-before: page; margin-top: 0; border-top: 0; padding-top: 0; }
  .recipe img { max-height: 8cm; break-inside: avoid; }
  .ingredients li, h2, h3 { break-inside: avoid; }
  h2, h3 { break-after: avoid; }
}
`;

const ENTITIES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

/** Everything people typed goes through this before it becomes part of the page. */
function escape(text: string): string {
  return text.replace(/[&<>"']/g, (sign) => ENTITIES[sign]!);
}

/** The recipes as data, so a later version of Handa could read the file back. */
function fileData(recipes: readonly OwnRecipe[], photos: ReadonlyMap<string, string>, savedAt: number): string {
  const data = {
    app: "handa",
    version: FILE_VERSION,
    savedAt: new Date(savedAt).toISOString(),
    recipes: recipes.map((recipe, index) => ({
      name: recipe.name,
      course: recipe.course,
      serves: recipe.serves,
      ingredients: recipe.ingredients.map(({ name, amount }) => ({ name, amount })),
      body: recipe.body,
      url: recipe.url,
      // The id of the <img> that holds it, so no photo is in the file twice.
      photo: photos.has(recipe.id) ? `photo-${index + 1}` : null,
    })),
  };
  // Without "<" no text can end the script element it sits in.
  return JSON.stringify(data).replace(/</g, "\\u003c");
}

function recipeSection(recipe: OwnRecipe, number: number, photo: string | undefined): string {
  const facts = [t(`courseOne.${recipe.course}`), ...(recipe.serves ? [t("recipes.serves", { serves: recipe.serves })] : [])];
  const parts = [`<h2>${escape(recipe.name)}</h2>`, `<p class="quiet">${escape(facts.join(", "))}</p>`];
  if (photo) parts.push(`<img id="photo-${number}" src="${escape(photo)}" alt="">`);
  else if (recipe.photoId) parts.push(`<p class="quiet">${escape(t("recipeFile.photoMissing"))}</p>`);
  if (recipe.ingredients.length > 0) {
    const rows = recipe.ingredients.map(({ name, amount }) => `<li>${amount ? `<strong>${escape(amount)}</strong> ` : ""}${escape(name)}</li>`);
    parts.push(`<h3>${escape(t("recipes.ingredients"))}</h3>`, `<ul class="ingredients">\n${rows.join("\n")}\n</ul>`);
  }
  if (recipe.body) parts.push(`<h3>${escape(t("recipes.text"))}</h3>`, `<p class="text">${escape(recipe.body)}</p>`);
  if (recipe.url) {
    const url = escape(recipe.url);
    // The Worker only stores web addresses; anything else stays plain text.
    parts.push(/^https?:\/\//i.test(recipe.url) ? `<p><a href="${url}" rel="noopener noreferrer">${url}</a></p>` : `<p>${url}</p>`);
  }
  return `<section class="recipe" id="recipe-${number}">\n${parts.join("\n")}\n</section>`;
}

/**
 * The whole file. `photos` has a data: address per recipe id; a recipe with a
 * photo that is not in there is named as missing its photo.
 */
export function recipeFile(recipes: readonly OwnRecipe[], photos: ReadonlyMap<string, string>, owner: string, date: string, savedAt: number): string {
  const missing = recipes.filter((recipe) => recipe.photoId !== null && !photos.has(recipe.id)).map((recipe) => recipe.name);
  const title = t("recipeFile.title", { name: owner });
  const names = recipes.map((recipe, index) => `<li><a href="#recipe-${index + 1}">${escape(recipe.name)}</a></li>`);
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">
<title>${escape(title)}</title>
<style>${STYLES}</style>
</head>
<body>
<h1>${escape(title)}</h1>
<p class="quiet">${escape(t("recipeFile.saved", { date }))}</p>
${missing.length > 0 ? `<p><strong>${escape(t("recipeFile.missing", { names: missing.join(", ") }))}</strong></p>\n` : ""}<ol class="names">
${names.join("\n")}
</ol>
${recipes.map((recipe, index) => recipeSection(recipe, index + 1, photos.get(recipe.id))).join("\n")}
<script type="application/json" id="handa-recipes">${fileData(recipes, photos, savedAt)}</script>
</body>
</html>
`;
}
