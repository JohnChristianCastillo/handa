// Recipes: one per permanent dish, reached through a party's idea of it.

import type { Recipe } from "../../shared/api";
import { LIMITS, type Course } from "../../shared/rules";

interface RecipeRow {
  url: string | null;
  body: string | null;
  updated_at: number;
}

/** The recipe of the dish behind a live idea, or null when it has none. */
export async function getRecipe(db: D1Database, ideaId: string): Promise<Recipe | null> {
  const row = await db
    .prepare(
      `SELECT r.url, r.body, r.updated_at FROM recipe r JOIN party_dish d ON d.dish_id = r.dish_id
       WHERE d.id = ? AND d.deleted_at IS NULL`,
    )
    .bind(ideaId)
    .first<RecipeRow>();
  return row ? { url: row.url, body: row.body, updatedAt: row.updated_at } : null;
}

export interface DishCopy {
  name: string;
  course: Course;
  photoId: string | null;
  url: string | null;
  body: string | null;
  ingredients: { name: string; amount: string | null }[];
}

/** Everything of a live idea that goes along when it is saved as a person's own recipe, or null. */
export async function dishToCopy(db: D1Database, partyId: string, ideaId: string): Promise<DishCopy | null> {
  const [dish, ingredients] = await db.batch([
    db
      .prepare(
        `SELECT d.name, d.course, d.photo_id AS photoId, r.url, r.body
         FROM party_dish d LEFT JOIN recipe r ON r.dish_id = d.dish_id
         WHERE d.id = ? AND d.party_id = ? AND d.deleted_at IS NULL`,
      )
      .bind(ideaId, partyId),
    db
      .prepare(
        `SELECT name, amount FROM shopping_item WHERE party_dish_id = ? AND party_id = ? AND deleted_at IS NULL
         ORDER BY created_at, id LIMIT ?`,
      )
      .bind(ideaId, partyId, LIMITS.ingredientsPerRecipe),
  ]);
  const row = dish!.results[0] as Omit<DishCopy, "ingredients"> | undefined;
  return row ? { ...row, ingredients: ingredients!.results as DishCopy["ingredients"] } : null;
}

/**
 * Saves the recipe of the dish behind a live idea; both parts empty removes it.
 * False when the idea is gone.
 */
export async function setRecipe(
  db: D1Database,
  ideaId: string,
  recipe: { url: string | null; body: string | null },
  personId: string,
  now: number,
): Promise<boolean> {
  if (recipe.url === null && recipe.body === null) return deleteRecipe(db, ideaId);
  const result = await db
    .prepare(
      `INSERT INTO recipe (dish_id, url, body, updated_by, updated_at)
       SELECT dish_id, ?2, ?3, ?4, ?5 FROM party_dish WHERE id = ?1 AND deleted_at IS NULL
       ON CONFLICT (dish_id) DO UPDATE SET url = excluded.url, body = excluded.body,
         updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
    )
    .bind(ideaId, recipe.url, recipe.body, personId, now)
    .run();
  return result.meta.changes > 0;
}

/** Removes the recipe of the dish behind a live idea. False when the idea is gone. */
export async function deleteRecipe(db: D1Database, ideaId: string): Promise<boolean> {
  const [idea] = await db.batch([
    db.prepare("SELECT 1 AS yes FROM party_dish WHERE id = ? AND deleted_at IS NULL").bind(ideaId),
    db.prepare("DELETE FROM recipe WHERE dish_id = (SELECT dish_id FROM party_dish WHERE id = ? AND deleted_at IS NULL)").bind(ideaId),
  ]);
  return idea!.results.length > 0;
}
