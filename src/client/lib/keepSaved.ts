import type { OwnRecipeResponse, OwnRecipesResponse } from "../../shared/api";
import { changeAnswer, keepAnswer } from "./answers";
import { apiPath } from "./api";
import { withSaved } from "./recipes";

/** After saving a recipe: its page and the list already show it as it is now. */
export function keepSaved(saved: OwnRecipeResponse): void {
  keepAnswer(apiPath`/api/recipes/${saved.recipe.id}`, saved);
  changeAnswer<OwnRecipesResponse>("/api/recipes", (list) => withSaved(list, saved));
}
