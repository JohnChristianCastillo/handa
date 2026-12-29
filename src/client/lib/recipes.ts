// Finding a recipe in the list. No DOM types, so the tests can use it.

import { SCALES } from "../../shared/amounts";
import type { OwnRecipeResponse, OwnRecipesResponse, OwnRecipeSummary } from "../../shared/api";
import { matchKey } from "../../shared/names";
import { canAddRecipeToParty, type Course, type RecipeLevel } from "../../shared/rules";

/** The scales to choose from, as buttons. */
export const SCALE_OPTIONS = SCALES.map((value) => ({ value, label: value === "0.5" ? "½x" : `${value}x` }));

export interface RecipeFilter {
  text: string;
  /** "" is every course. */
  course: Course | "";
  /** Mine only, or also the ones other people share. */
  mineOnly: boolean;
}

/** Without accents and capitals, so "creme" finds "Crème brûlée". */
function plain(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

/** Every typed word has to be in the name or in an ingredient. */
export function filterRecipes(recipes: readonly OwnRecipeSummary[], filter: RecipeFilter, meId: string): OwnRecipeSummary[] {
  const words = plain(filter.text).split(/\s+/).filter(Boolean);
  return recipes.filter((recipe) => {
    if (filter.mineOnly && recipe.owner.id !== meId) return false;
    if (filter.course && recipe.course !== filter.course) return false;
    const searched = plain([recipe.name, ...recipe.ingredientNames].join("\n"));
    return words.every((word) => searched.includes(word));
  });
}

/** The list with a recipe as it was just saved, new or changed. */
export function withSaved(list: OwnRecipesResponse, { recipe, count, limit }: OwnRecipeResponse): OwnRecipesResponse {
  const { id, name, course, owner, sharedWith, photoId, updatedAt } = recipe;
  const ingredientNames = recipe.ingredients.map((ingredient) => ingredient.name);
  const saved: OwnRecipeSummary = { id, name, course, owner, sharedWith, ingredientNames, hasPhoto: photoId !== null, photoId, updatedAt };
  const recipes = [...list.recipes.filter((one) => one.id !== id), saved].sort((a, b) => a.name.localeCompare(b.name));
  return { ...list, recipes, count, limit };
}

/** The list without a recipe of mine that was just deleted. */
export function withoutRecipe(list: OwnRecipesResponse, recipeId: string): OwnRecipesResponse {
  const recipes = list.recipes.filter((one) => one.id !== recipeId);
  return { ...list, recipes, count: list.count - (list.recipes.length - recipes.length) };
}

/** Whether I may add a recipe to a party. The API only sends recipes I can read, so that part is a given. */
export function canAddToParty(recipe: { owner: { id: string }; sharedWith: RecipeLevel }, meId: string): boolean {
  const viewer = { personId: meId, hasKitchen: true, sameKitchen: true };
  return canAddRecipeToParty(viewer, { ownerId: recipe.owner.id, ownerHasKitchen: true, sharedWith: recipe.sharedWith }) === null;
}

/** Every ingredient name in my own recipes once, by name, to suggest while typing. */
export function myIngredientNames(recipes: readonly OwnRecipeSummary[], meId: string): string[] {
  const byKey = new Map<string, string>();
  for (const recipe of recipes) {
    if (recipe.owner.id !== meId) continue;
    for (const name of recipe.ingredientNames) if (!byKey.has(matchKey(name))) byKey.set(matchKey(name), name);
  }
  return [...byKey.values()].sort((a, b) => a.localeCompare(b));
}

/** Where a recipe's photo is served, large or as the plate thumbnail. */
export function recipePhotoUrl(recipeId: string, photoId: string, size: "full" | "thumb"): string {
  const path = `/api/recipes/${encodeURIComponent(recipeId)}/photos/${encodeURIComponent(photoId)}`;
  return size === "thumb" ? `${path}/thumb` : path;
}
