// Recipes that belong to a person. (store/recipes.ts is about the recipe text
// of a dish in a party.) Deleted recipes are never returned; who may read or
// change a live one is decided by the rules.

import type { OwnRecipe, OwnRecipeSummary, PersonRef, RecipeIngredient } from "../../shared/api";
import { LIMITS, type Course, type RecipeFacts, type RecipeLevel } from "../../shared/rules";
import { newId } from "../lib/crypto";
import { kitchenOn } from "./kitchen";
import { renameMealsStatement } from "./meals";
import { personRef } from "./people";
import { readableBy, sameKitchen } from "./sharing";

interface RecipeRow {
  id: string;
  person_id: string;
  name: string;
  course: Course;
  url: string | null;
  body: string | null;
  serves: string | null;
  photo_id: string | null;
  shared_at: number | null;
  kitchen_shared_at: number | null;
  created_at: number;
  updated_at: number;
  owner_on: number;
  same_kitchen: number;
}

interface IngredientRow {
  id: string;
  recipe_id: string;
  name: string;
  amount: string | null;
}

/** Everything of a recipe that a save writes, apart from its ingredients. */
export interface RecipeFields {
  name: string;
  course: Course;
  url: string | null;
  body: string | null;
  serves: string | null;
}

/** A recipe with its owner's id; the name comes from PEOPLE. */
export type StoredRecipe = Omit<OwnRecipe, "owner"> & { ownerId: string };
export type StoredSummary = Omit<OwnRecipeSummary, "owner"> & { ownerId: string };

/** The recipe with its owner's name from a namesById map. */
export function withOwner<T extends { ownerId: string }>(recipe: T, names: Map<string, string>): Omit<T, "ownerId"> & { owner: PersonRef } {
  const { ownerId, ...rest } = recipe;
  return { ...rest, owner: personRef(names, ownerId) };
}

const COLUMNS = `r.id, r.person_id, r.name, r.course, r.url, r.body, r.serves, r.photo_id, r.shared_at, r.kitchen_shared_at,
  r.created_at, r.updated_at, ${kitchenOn("r.person_id")} AS owner_on`;

function levelOf(row: Pick<RecipeRow, "shared_at" | "kitchen_shared_at">): RecipeLevel {
  if (row.shared_at !== null) return "everyone";
  return row.kitchen_shared_at !== null ? "kitchen" : "me";
}

function toRecipe(row: RecipeRow, ingredients: RecipeIngredient[]): StoredRecipe {
  return {
    id: row.id,
    ownerId: row.person_id,
    name: row.name,
    course: row.course,
    url: row.url,
    body: row.body,
    serves: row.serves,
    ingredients,
    photoId: row.photo_id,
    sharedWith: levelOf(row),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function byRecipe(rows: IngredientRow[]): Map<string, RecipeIngredient[]> {
  const map = new Map<string, RecipeIngredient[]>();
  for (const { id, recipe_id, name, amount } of rows) {
    const list = map.get(recipe_id);
    if (list) list.push({ id, name, amount });
    else map.set(recipe_id, [{ id, name, amount }]);
  }
  return map;
}

/** What the rules need to know: about the recipe, and whether the viewer uses the same kitchen as its owner. */
interface ForRules {
  facts: RecipeFacts;
  sameKitchen: boolean;
}

/** A live recipe, for this viewer to be checked by the rules, or null. */
export async function getOwnRecipe(db: D1Database, recipeId: string, viewerId: string): Promise<({ recipe: StoredRecipe } & ForRules) | null> {
  const [recipes, ingredients] = await db.batch([
    db
      .prepare(
        `SELECT ${COLUMNS}, ${sameKitchen("r.person_id", "?2")} AS same_kitchen
         FROM own_recipe r WHERE r.id = ?1 AND r.deleted_at IS NULL`,
      )
      .bind(recipeId, viewerId),
    db.prepare("SELECT id, recipe_id, name, amount FROM own_recipe_ingredient WHERE recipe_id = ? ORDER BY position").bind(recipeId),
  ]);
  const row = recipes!.results[0] as RecipeRow | undefined;
  if (!row) return null;
  return {
    recipe: toRecipe(row, byRecipe(ingredients!.results as IngredientRow[]).get(row.id) ?? []),
    facts: { ownerId: row.person_id, ownerHasKitchen: row.owner_on === 1, sharedWith: levelOf(row) },
    sameKitchen: row.same_kitchen === 1,
  };
}

/** The recipes this person can read: their own, and those shared with their kitchen or with everyone. By name, without their text. */
export async function listRecipes(db: D1Database, personId: string): Promise<({ summary: StoredSummary } & ForRules)[]> {
  const visible = readableBy("?1");
  const [recipes, ingredients] = await db.batch([
    db
      .prepare(
        `SELECT r.id, r.person_id, r.name, r.course, r.photo_id, r.shared_at, r.kitchen_shared_at, r.updated_at,
           ${sameKitchen("r.person_id", "?1")} AS same_kitchen FROM own_recipe r
         WHERE ${visible} ORDER BY r.name COLLATE NOCASE, r.id`,
      )
      .bind(personId),
    db
      .prepare(
        `SELECT i.id, i.recipe_id, i.name, i.amount FROM own_recipe_ingredient i JOIN own_recipe r ON r.id = i.recipe_id
         WHERE ${visible} ORDER BY i.recipe_id, i.position`,
      )
      .bind(personId),
  ]);
  const lists = byRecipe(ingredients!.results as IngredientRow[]);
  type Row = Pick<RecipeRow, "id" | "person_id" | "name" | "course" | "photo_id" | "shared_at" | "kitchen_shared_at" | "updated_at" | "same_kitchen">;
  return (recipes!.results as Row[]).map((row) => ({
    summary: {
      id: row.id,
      ownerId: row.person_id,
      name: row.name,
      course: row.course,
      sharedWith: levelOf(row),
      ingredientNames: (lists.get(row.id) ?? []).map((ingredient) => ingredient.name),
      hasPhoto: row.photo_id !== null,
      photoId: row.photo_id,
      updatedAt: row.updated_at,
    },
    facts: { ownerId: row.person_id, ownerHasKitchen: true, sharedWith: levelOf(row) },
    sameKitchen: row.same_kitchen === 1,
  }));
}

/** All live recipes of one person in full, by name. Never anyone else's. */
export async function exportRecipes(db: D1Database, personId: string): Promise<StoredRecipe[]> {
  const [recipes, ingredients] = await db.batch([
    db
      .prepare(`SELECT ${COLUMNS} FROM own_recipe r WHERE r.person_id = ? AND r.deleted_at IS NULL ORDER BY r.name COLLATE NOCASE, r.id`)
      .bind(personId),
    db
      .prepare(
        `SELECT i.id, i.recipe_id, i.name, i.amount FROM own_recipe_ingredient i JOIN own_recipe r ON r.id = i.recipe_id
         WHERE r.person_id = ? AND r.deleted_at IS NULL ORDER BY i.recipe_id, i.position`,
      )
      .bind(personId),
  ]);
  const lists = byRecipe(ingredients!.results as IngredientRow[]);
  return (recipes!.results as RecipeRow[]).map((row) => toRecipe(row, lists.get(row.id) ?? []));
}

const LIVE_COUNT = "(SELECT COUNT(*) FROM own_recipe WHERE person_id = ?1 AND deleted_at IS NULL)";
const LIMIT = "COALESCE((SELECT recipe_limit FROM kitchen_access WHERE person_id = ?1), ?2)";

/** How many recipes this person has, and how many they may have. */
export async function recipeCount(db: D1Database, personId: string): Promise<{ count: number; limit: number }> {
  const row = await db
    .prepare(`SELECT ${LIVE_COUNT} AS count, ${LIMIT} AS "limit"`)
    .bind(personId, LIMITS.recipesPerPerson)
    .first<{ count: number; limit: number }>();
  return row ?? { count: 0, limit: LIMITS.recipesPerPerson };
}

interface NewRecipe extends RecipeFields {
  id: string;
  photoId: string | null;
  ingredients: readonly { name: string; amount: string | null }[];
}

/**
 * Stores a new private recipe with its ingredients. The limit is part of the
 * insert, so two requests at once never pass it. False when there is no room;
 * nothing is written then.
 */
export async function addRecipe(db: D1Database, personId: string, recipe: NewRecipe, now: number): Promise<boolean> {
  const rows = recipe.ingredients.map(({ name, amount }) => ({ id: newId(), name, amount }));
  const [inserted] = await db.batch([
    db
      .prepare(
        `INSERT INTO own_recipe (id, person_id, name, course, url, body, serves, photo_id, created_at, updated_at)
         SELECT ?3, ?1, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?10 WHERE ${LIVE_COUNT} < ${LIMIT}`,
      )
      .bind(
        personId,
        LIMITS.recipesPerPerson,
        recipe.id,
        recipe.name,
        recipe.course,
        recipe.url,
        recipe.body,
        recipe.serves,
        recipe.photoId,
        now,
      ),
    db
      .prepare(
        `INSERT INTO own_recipe_ingredient (id, recipe_id, name, amount, position)
         SELECT value ->> 'id', ?1, value ->> 'name', value ->> 'amount', key FROM json_each(?2)
         WHERE EXISTS (SELECT 1 FROM own_recipe WHERE id = ?1)`,
      )
      .bind(recipe.id, JSON.stringify(rows)),
  ]);
  return inserted!.meta.changes > 0;
}

/**
 * Saves a recipe that is still at version `from`, all or nothing. With
 * `ingredients`, that is the whole list: rows with an id keep it (the caller
 * checked that the ids are this recipe's), rows without one are new, the rest
 * goes. Its open meals follow a new name. False when the recipe changed or was deleted meanwhile.
 */
export async function saveRecipe(
  db: D1Database,
  recipeId: string,
  from: number,
  fields: RecipeFields,
  ingredients: readonly { id?: string; name: string; amount: string | null }[] | null,
  now: number,
): Promise<boolean> {
  const unchanged = "EXISTS (SELECT 1 FROM own_recipe WHERE id = ?1 AND updated_at = ?2 AND deleted_at IS NULL)";
  const statements = [renameMealsStatement(db, recipeId, from, fields.name, now)];
  if (ingredients) {
    const rows = JSON.stringify(ingredients.map(({ id, name, amount }) => ({ id: id ?? newId(), name, amount })));
    statements.push(
      db
        .prepare(
          `DELETE FROM own_recipe_ingredient WHERE recipe_id = ?1 AND ${unchanged}
           AND id NOT IN (SELECT value ->> 'id' FROM json_each(?3))`,
        )
        .bind(recipeId, from, rows),
      db
        .prepare(
          `INSERT INTO own_recipe_ingredient (id, recipe_id, name, amount, position)
           SELECT value ->> 'id', ?1, value ->> 'name', value ->> 'amount', key FROM json_each(?3) WHERE ${unchanged}
           ON CONFLICT (id) DO UPDATE SET name = excluded.name, amount = excluded.amount, position = excluded.position
           WHERE own_recipe_ingredient.recipe_id = excluded.recipe_id`,
        )
        .bind(recipeId, from, rows),
    );
  }
  // Last, because it moves the version the statements above look at. Always
  // forward, also for two saves in the same millisecond.
  statements.push(
    db
      .prepare(
        `UPDATE own_recipe SET name = ?3, course = ?4, url = ?5, body = ?6, serves = ?7, updated_at = MAX(?8, updated_at + 1)
         WHERE id = ?1 AND updated_at = ?2 AND deleted_at IS NULL`,
      )
      .bind(recipeId, from, fields.name, fields.course, fields.url, fields.body, fields.serves, now),
  );
  const results = await db.batch(statements);
  return results.at(-1)!.meta.changes > 0;
}

/** Sets who can read a recipe. Not a new version: the text stays as it is. */
export async function setSharedWith(db: D1Database, recipeId: string, level: RecipeLevel, now: number): Promise<boolean> {
  const { meta } = await db
    .prepare(
      `UPDATE own_recipe SET shared_at = CASE WHEN ?2 = 'everyone' THEN COALESCE(shared_at, ?3) END,
         kitchen_shared_at = CASE WHEN ?2 = 'kitchen' THEN COALESCE(kitchen_shared_at, ?3) END
       WHERE id = ?1 AND deleted_at IS NULL`,
    )
    .bind(recipeId, level, now)
    .run();
  return meta.changes > 0;
}

/**
 * Sets (or with null, removes) the photo of a live recipe and returns the photo
 * it replaced, read and written in one batch. Null when the recipe is gone. Not
 * a new version either, so saving a form after adding its photo works.
 */
export async function setRecipePhoto(
  db: D1Database,
  recipeId: string,
  photoId: string | null,
): Promise<{ previous: string | null } | null> {
  return replacePhoto(
    db,
    recipeId,
    db.prepare("UPDATE own_recipe SET photo_id = ? WHERE id = ? AND deleted_at IS NULL").bind(photoId, recipeId),
  );
}

/** Deletes a recipe and returns the photo it had, whose files can go. Null when it was gone already. */
export async function deleteOwnRecipe(db: D1Database, recipeId: string, now: number): Promise<{ previous: string | null } | null> {
  return replacePhoto(
    db,
    recipeId,
    db.prepare("UPDATE own_recipe SET deleted_at = ?, photo_id = NULL WHERE id = ? AND deleted_at IS NULL").bind(now, recipeId),
  );
}

async function replacePhoto(db: D1Database, recipeId: string, update: D1PreparedStatement): Promise<{ previous: string | null } | null> {
  const [before, result] = await db.batch([
    db.prepare("SELECT photo_id FROM own_recipe WHERE id = ? AND deleted_at IS NULL").bind(recipeId),
    update,
  ]);
  if (result!.meta.changes === 0) return null;
  return { previous: (before!.results[0] as { photo_id: string | null } | undefined)?.photo_id ?? null };
}
