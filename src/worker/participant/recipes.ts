import { Hono, type Context, type MiddlewareHandler } from "hono";
import type { OwnRecipeResponse, OwnRecipesExportResponse, OwnRecipesResponse } from "../../shared/api";
import { normaliseRecipeUrl } from "../../shared/recipe";
import { canChangeRecipe, canReadRecipe, type RecipeViewer } from "../../shared/rules";
import { newId } from "../lib/crypto";
import { apiError, readJson } from "../lib/http";
import { rateLimit } from "../lib/rateLimit";
import { emptyBody, ownRecipeBody, ownRecipePatchBody, refusalResponse } from "../schemas";
import { hasKitchen } from "../store/kitchen";
import * as recipes from "../store/ownRecipes";
import * as people from "../store/people";
import * as photos from "../store/photos";
import { participantAuth, type ParticipantVariables } from "./auth";
import { photoResponse, readPhotoUpload } from "./photoFiles";
import { visitorOf } from "./visitor";

type RecipeEnv = { Bindings: Env; Variables: ParticipantVariables };
type RecipeContext = Context<RecipeEnv>;

/** Without Kitchen access these routes do not exist. */
const kitchenAuth: MiddlewareHandler<RecipeEnv> = async (c, next) => {
  if (!(await hasKitchen(c.env.DB, c.get("me").id))) return apiError(c, 404, "not_found");
  return next();
};

/** The logged-in person as the rules see them. Kitchens cannot be shared yet, so nobody is in the same one. */
function viewer(c: RecipeContext): RecipeViewer {
  return { personId: c.get("me").id, hasKitchen: true, sameKitchen: false };
}

/** The recipe from the URL, if the logged-in person may do this with it. */
async function loadRecipe(c: RecipeContext, rule: typeof canReadRecipe): Promise<recipes.StoredRecipe | Response> {
  const found = await recipes.getOwnRecipe(c.env.DB, c.req.param("recipeId") ?? "");
  if (!found) return apiError(c, 404, "not_found");
  const refusal = rule(viewer(c), found.facts);
  return refusal ? refusalResponse(c, refusal) : found.recipe;
}

async function recipeResponse(c: RecipeContext, recipeId: string, status: 200 | 201 = 200): Promise<Response> {
  const found = await recipes.getOwnRecipe(c.env.DB, recipeId);
  if (!found || canReadRecipe(viewer(c), found.facts)) return apiError(c, 404, "not_found");
  const me = c.get("me");
  const [names, room, visitor] = await Promise.all([
    people.namesById(c.env.PEOPLE, [found.recipe.ownerId]),
    recipes.recipeCount(c.env.DB, me.id),
    visitorOf(c.env, me),
  ]);
  return c.json<OwnRecipeResponse>({ ...visitor, recipe: recipes.withOwner(found.recipe, names), ...room }, status);
}

/** Recipes of a person, mounted at /api/recipes. */
export function recipeRoutes() {
  const api = new Hono<RecipeEnv>();

  api.use("*", participantAuth, kitchenAuth);
  api.on(["POST", "PATCH", "PUT", "DELETE"], "*", rateLimit("WRITE_LIMIT"));

  api.get("/", async (c) => {
    const me = c.get("me");
    const [found, room, visitor] = await Promise.all([
      recipes.listRecipes(c.env.DB, me.id),
      recipes.recipeCount(c.env.DB, me.id),
      visitorOf(c.env, me),
    ]);
    const readable = found.filter(({ facts }) => canReadRecipe(viewer(c), facts) === null).map(({ summary }) => summary);
    const names = await people.namesById(c.env.PEOPLE, readable.map((recipe) => recipe.ownerId));
    return c.json<OwnRecipesResponse>({
      ...visitor,
      recipes: readable.map((recipe) => recipes.withOwner(recipe, names)),
      ...room,
    });
  });

  api.post("/", async (c) => {
    const body = await readJson(c, ownRecipeBody);
    if (!body.ok) return body.response;
    const { name, course, body: text = null, serves = null, ingredients = [] } = body.data;
    const url = body.data.url ? normaliseRecipeUrl(body.data.url) : null;
    if (body.data.url && url === null) return apiError(c, 400, "recipe_url");
    const id = newId();
    const added = await recipes.addRecipe(
      c.env.DB,
      c.get("me").id,
      { id, name, course, url, body: text, serves, photoId: null, ingredients: ingredients.map(({ name, amount = null }) => ({ name, amount })) },
      Date.now(),
    );
    return added ? recipeResponse(c, id, 201) : apiError(c, 409, "recipe_limit");
  });

  // Before /:recipeId, or "export" would be read as an id.
  api.get("/export", async (c) => {
    const me = c.get("me");
    const mine = await recipes.exportRecipes(c.env.DB, me.id);
    const names = new Map([[me.id, me.name]]);
    return c.json<OwnRecipesExportResponse>({ recipes: mine.map((recipe) => recipes.withOwner(recipe, names)) });
  });

  api.get("/:recipeId", (c) => recipeResponse(c, c.req.param("recipeId")));

  api.patch("/:recipeId", async (c) => {
    const recipe = await loadRecipe(c, canChangeRecipe);
    if (recipe instanceof Response) return recipe;
    const body = await readJson(c, ownRecipePatchBody);
    if (!body.ok) return body.response;
    const { updatedAt, ingredients, ...changes } = body.data;
    if (updatedAt !== recipe.updatedAt) return apiError(c, 409, "recipe_changed");
    const known = new Set(recipe.ingredients.map((ingredient) => ingredient.id));
    if (ingredients?.some((row) => row.id !== undefined && !known.has(row.id))) return apiError(c, 400, "unknown_ingredient");
    let url = recipe.url;
    if (changes.url !== undefined) {
      url = changes.url === null ? null : normaliseRecipeUrl(changes.url);
      if (changes.url !== null && url === null) return apiError(c, 400, "recipe_url");
    }
    const saved = await recipes.saveRecipe(
      c.env.DB,
      recipe.id,
      updatedAt,
      {
        name: changes.name ?? recipe.name,
        course: changes.course ?? recipe.course,
        url,
        body: changes.body === undefined ? recipe.body : changes.body,
        serves: changes.serves === undefined ? recipe.serves : changes.serves,
      },
      ingredients?.map(({ id, name, amount = null }) => ({ id, name, amount })) ?? null,
      Date.now(),
    );
    return saved ? recipeResponse(c, recipe.id) : apiError(c, 409, "recipe_changed");
  });

  api.delete("/:recipeId", async (c) => {
    const recipe = await loadRecipe(c, canChangeRecipe);
    if (recipe instanceof Response) return recipe;
    const deleted = await recipes.deleteOwnRecipe(c.env.DB, recipe.id, Date.now());
    if (!deleted) return apiError(c, 404, "not_found");
    await photos.deletePhotoFiles(c.env.PHOTOS, photos.recipeFolder(recipe.id), deleted.previous);
    return c.body(null, 204);
  });

  // ---------- sharing and copying ----------

  api.put("/:recipeId/shared", async (c) => {
    const recipe = await loadRecipe(c, canChangeRecipe);
    if (recipe instanceof Response) return recipe;
    const body = await readJson(c, emptyBody);
    if (!body.ok) return body.response;
    await recipes.setShared(c.env.DB, recipe.id, true, Date.now());
    return recipeResponse(c, recipe.id);
  });

  api.delete("/:recipeId/shared", async (c) => {
    const recipe = await loadRecipe(c, canChangeRecipe);
    if (recipe instanceof Response) return recipe;
    await recipes.setShared(c.env.DB, recipe.id, false, Date.now());
    return recipeResponse(c, recipe.id);
  });

  // Someone else's recipe becomes a private one of my own. Neither side
  // changes the other afterwards.
  api.post("/:recipeId/copy", async (c) => {
    const recipe = await loadRecipe(c, canReadRecipe);
    if (recipe instanceof Response) return recipe;
    const body = await readJson(c, emptyBody);
    if (!body.ok) return body.response;
    const me = c.get("me").id;
    if (recipe.ownerId === me) return apiError(c, 409, "own_recipe");
    // Only to save copying the photo for nothing: the insert decides.
    const room = await recipes.recipeCount(c.env.DB, me);
    if (room.count >= room.limit) return apiError(c, 409, "recipe_limit");
    const id = newId();
    const folder = photos.recipeFolder(id);
    const photoId = await photos.copyPhoto(c.env.PHOTOS, photos.recipeFolder(recipe.id), recipe.photoId, folder);
    let added = false;
    try {
      added = await recipes.addRecipe(c.env.DB, me, { ...recipe, id, photoId }, Date.now());
    } finally {
      if (!added) await photos.deletePhotoFiles(c.env.PHOTOS, folder, photoId);
    }
    return added ? recipeResponse(c, id, 201) : apiError(c, 409, "recipe_limit");
  });

  // ---------- photo ----------
  // The same files, checks and write order as a dish photo.

  api.put("/:recipeId/photo", rateLimit("UPLOAD_LIMIT"), async (c) => {
    const recipe = await loadRecipe(c, canChangeRecipe);
    if (recipe instanceof Response) return recipe;
    const files = await readPhotoUpload(c);
    if (files instanceof Response) return files;
    const folder = photos.recipeFolder(recipe.id);
    const photoId = await photos.storePhoto(c.env.PHOTOS, folder, files.full, files.thumb);
    const replaced = await recipes.setRecipePhoto(c.env.DB, recipe.id, photoId);
    // Deleted meanwhile: the new files have nothing to belong to.
    await photos.deletePhotoFiles(c.env.PHOTOS, folder, replaced ? replaced.previous : photoId);
    return replaced ? recipeResponse(c, recipe.id) : apiError(c, 404, "not_found");
  });

  api.delete("/:recipeId/photo", async (c) => {
    const recipe = await loadRecipe(c, canChangeRecipe);
    if (recipe instanceof Response) return recipe;
    const replaced = await recipes.setRecipePhoto(c.env.DB, recipe.id, null);
    if (!replaced) return apiError(c, 404, "not_found");
    await photos.deletePhotoFiles(c.env.PHOTOS, photos.recipeFolder(recipe.id), replaced.previous);
    return recipeResponse(c, recipe.id);
  });

  const servePhoto = (size: photos.PhotoSize) => async (c: RecipeContext) => {
    const recipe = await loadRecipe(c, canReadRecipe);
    if (recipe instanceof Response) return recipe;
    if (recipe.photoId === null || recipe.photoId !== c.req.param("photoId")) return apiError(c, 404, "not_found");
    return photoResponse(c, c.env.PHOTOS, photos.recipeFolder(recipe.id), recipe.photoId, size);
  };
  api.get("/:recipeId/photos/:photoId", servePhoto("full"));
  api.get("/:recipeId/photos/:photoId/thumb", servePhoto("thumb"));

  return api;
}
