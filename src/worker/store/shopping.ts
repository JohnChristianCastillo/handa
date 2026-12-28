// The shared shopping list of a party, in the DB database. Writes set a state
// instead of toggling it, so two people doing the same thing at once agree.

import type { ShoppingItem, ShoppingManyAction } from "../../shared/api";
import { LIMITS, type ShoppingFacts } from "../../shared/rules";
import { newId } from "../lib/crypto";
import { personRef } from "./people";

export interface ShoppingRow {
  id: string;
  name: string;
  amount: string | null;
  dish_id: string | null;
  dish_name: string | null;
  added_by: string;
  getting_by: string | null;
  bought_by: string | null;
  bought_at: number | null;
  created_at: number;
}

/** The live items of a party, oldest first, with the name of a live dish they are for. */
export function shoppingStatement(db: D1Database, partyId: string): D1PreparedStatement {
  return db
    .prepare(
      `SELECT s.id, s.name, s.amount, d.id AS dish_id, d.name AS dish_name, s.added_by, s.getting_by,
         s.bought_by, s.bought_at, s.created_at
       FROM shopping_item s LEFT JOIN party_dish d ON d.id = s.party_dish_id AND d.deleted_at IS NULL
       WHERE s.party_id = ? AND s.deleted_at IS NULL ORDER BY s.created_at, s.id`,
    )
    .bind(partyId);
}

/** Every person id in these rows, for the name lookup. */
export function shoppingPersonIds(rows: readonly ShoppingRow[]): string[] {
  return rows.flatMap((row) => [row.added_by, row.getting_by, row.bought_by].filter((id): id is string => id !== null));
}

export function toShoppingItems(rows: readonly ShoppingRow[], names: Map<string, string>): ShoppingItem[] {
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    amount: row.amount,
    dish: row.dish_id && row.dish_name !== null ? { id: row.dish_id, name: row.dish_name } : null,
    addedBy: personRef(names, row.added_by),
    gettingBy: row.getting_by ? personRef(names, row.getting_by) : null,
    boughtBy: row.bought_by ? personRef(names, row.bought_by) : null,
    boughtAt: row.bought_at,
    createdAt: row.created_at,
  }));
}

interface FactsRow {
  id: string;
  added_by: string;
  getting_by: string | null;
  bought_by: string | null;
  suggested_by: string | null;
  cooks: string | null;
}

/** The facts the rules need about live items of a party, by id, with the live dish each belongs to. Missing ids are left out. */
export async function itemsFacts(db: D1Database, partyId: string, itemIds: readonly string[]): Promise<Map<string, ShoppingFacts>> {
  const { results } = await db
    .prepare(
      `SELECT s.id, s.added_by, s.getting_by, s.bought_by, d.suggested_by,
         (SELECT json_group_array(c.person_id) FROM claim c WHERE c.party_dish_id = d.id AND c.ended_at IS NULL) AS cooks
       FROM shopping_item s LEFT JOIN party_dish d ON d.id = s.party_dish_id AND d.deleted_at IS NULL
       WHERE s.id IN (SELECT value FROM json_each(?1)) AND s.party_id = ?2 AND s.deleted_at IS NULL`,
    )
    .bind(JSON.stringify(itemIds), partyId)
    .all<FactsRow>();
  return new Map(
    results.map((row) => [
      row.id,
      {
        addedBy: row.added_by,
        gettingBy: row.getting_by,
        boughtBy: row.bought_by,
        dish: row.suggested_by ? { suggestedBy: row.suggested_by, cookIds: JSON.parse(row.cooks ?? "[]") as string[] } : null,
      },
    ]),
  );
}

/** The facts the rules need about one live item in a party, with the live dish it belongs to, or null. */
export async function itemFacts(db: D1Database, partyId: string, itemId: string): Promise<ShoppingFacts | null> {
  return (await itemsFacts(db, partyId, [itemId])).get(itemId) ?? null;
}

export async function liveItemCount(db: D1Database, partyId: string): Promise<number> {
  const row = await db
    .prepare("SELECT COUNT(*) AS n FROM shopping_item WHERE party_id = ? AND deleted_at IS NULL")
    .bind(partyId)
    .first<{ n: number }>();
  return row?.n ?? 0;
}

/** Live items of a dish, apart from `exceptItemId` (the item being moved to it). */
export async function dishItemCount(db: D1Database, dishId: string, exceptItemId = ""): Promise<number> {
  const row = await db
    .prepare("SELECT COUNT(*) AS n FROM shopping_item WHERE party_dish_id = ? AND id != ? AND deleted_at IS NULL")
    .bind(dishId, exceptItemId)
    .first<{ n: number }>();
  return row?.n ?? 0;
}

/**
 * Why an item cannot belong to this dish, or null: it must be a live dish of
 * the party, holding fewer than 40 other ingredients.
 */
export async function dishProblem(
  db: D1Database,
  partyId: string,
  dishId: string | null,
  itemId = "",
  adding = 1,
): Promise<"not_found" | "too_many_ingredients" | null> {
  if (!dishId) return null;
  if (!(await isLiveDish(db, partyId, dishId))) return "not_found";
  return (await dishItemCount(db, dishId, itemId)) + adding > LIMITS.ingredientsPerDish ? "too_many_ingredients" : null;
}

/** True when the dish is a live idea in this party. */
export async function isLiveDish(db: D1Database, partyId: string, dishId: string): Promise<boolean> {
  const row = await db
    .prepare("SELECT 1 AS yes FROM party_dish WHERE id = ? AND party_id = ? AND deleted_at IS NULL")
    .bind(dishId, partyId)
    .first();
  return row !== null;
}

export interface ItemInput {
  name: string;
  amount: string | null;
  dishId: string | null;
}

/** An ingredient typed in the "Add an idea" form. `have`: it is already there. */
export interface IngredientInput {
  name: string;
  amount: string | null;
  have: boolean;
}

/** Inserts the ingredients of a new dish, to run in the same batch as the dish itself. */
export function ingredientStatements(
  db: D1Database,
  partyId: string,
  dishId: string,
  ingredients: readonly IngredientInput[],
  addedBy: string,
  now: number,
): D1PreparedStatement[] {
  if (ingredients.length === 0) return [];
  const rows = ingredients.map(({ name, amount, have }) => ({ id: newId(), name, amount, have }));
  // One statement for all of them, because D1 limits the queries per request.
  // One millisecond apart, so they keep the order they were typed in.
  return [
    db
      .prepare(
        `INSERT INTO shopping_item (id, party_id, party_dish_id, name, amount, added_by, bought_by, bought_at, created_at, updated_at)
         SELECT value ->> 'id', ?1, ?2, value ->> 'name', value ->> 'amount', ?3,
           CASE WHEN value ->> 'have' THEN ?3 END, CASE WHEN value ->> 'have' THEN ?4 END, ?4 + key, ?4 + key
         FROM json_each(?5)`,
      )
      .bind(partyId, dishId, addedBy, now, JSON.stringify(rows)),
  ];
}

/** Several ingredients of one dish in one batch: all or nothing. */
export async function addIngredients(
  db: D1Database,
  partyId: string,
  dishId: string,
  ingredients: readonly IngredientInput[],
  addedBy: string,
  now: number,
): Promise<void> {
  await db.batch(ingredientStatements(db, partyId, dishId, ingredients, addedBy, now));
}

export async function addItem(db: D1Database, partyId: string, input: ItemInput, addedBy: string, now: number): Promise<string> {
  const id = newId();
  await db
    .prepare(
      `INSERT INTO shopping_item (id, party_id, party_dish_id, name, amount, added_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(id, partyId, input.dishId, input.name, input.amount, addedBy, now, now)
    .run();
  return id;
}

/** Changes only the fields given; a null amount or dish clears it. */
export async function updateItem(db: D1Database, itemId: string, input: Partial<ItemInput>, now: number): Promise<void> {
  await db
    .prepare(
      `UPDATE shopping_item SET
         name = COALESCE(?1, name),
         amount = CASE WHEN ?2 THEN ?3 ELSE amount END,
         party_dish_id = CASE WHEN ?4 THEN ?5 ELSE party_dish_id END,
         updated_at = ?6
       WHERE id = ?7 AND deleted_at IS NULL`,
    )
    .bind(
      input.name ?? null,
      input.amount !== undefined ? 1 : 0,
      input.amount ?? null,
      input.dishId !== undefined ? 1 : 0,
      input.dishId ?? null,
      now,
      itemId,
    )
    .run();
}

export async function deleteItem(db: D1Database, itemId: string, now: number): Promise<void> {
  await db
    .prepare("UPDATE shopping_item SET deleted_at = ?1, updated_at = ?1 WHERE id = ?2 AND deleted_at IS NULL")
    .bind(now, itemId)
    .run();
}

/**
 * "I'll get this". Only while nobody else has it and it is not bought; the
 * check sits in the write, so of two people at once the first one has it.
 * False when the write did not happen.
 */
export async function setGetting(db: D1Database, itemId: string, personId: string, now: number): Promise<boolean> {
  const result = await db
    .prepare(
      `UPDATE shopping_item SET getting_by = ?1, updated_at = ?2
       WHERE id = ?3 AND deleted_at IS NULL AND bought_at IS NULL AND (getting_by IS NULL OR getting_by = ?1)`,
    )
    .bind(personId, now, itemId)
    .run();
  return result.meta.changes > 0;
}

/** Clears "I'll get this". With `onlyPerson`, only when that person has it. */
export async function clearGetting(db: D1Database, itemId: string, onlyPerson: string | null, now: number): Promise<void> {
  await db
    .prepare(
      `UPDATE shopping_item SET getting_by = NULL, updated_at = ?2
       WHERE id = ?3 AND deleted_at IS NULL AND (?1 IS NULL OR getting_by = ?1)`,
    )
    .bind(onlyPerson, now, itemId)
    .run();
}

/** Marks an item bought. Already bought stays bought, by the first person. */
export async function markBought(db: D1Database, itemId: string, personId: string, now: number): Promise<void> {
  await db
    .prepare(
      `UPDATE shopping_item SET bought_by = ?1, bought_at = ?2, updated_at = ?2
       WHERE id = ?3 AND deleted_at IS NULL AND bought_at IS NULL`,
    )
    .bind(personId, now, itemId)
    .run();
}

/** Marks an item not bought. Who was getting it stays. */
export async function markNotBought(db: D1Database, itemId: string, now: number): Promise<void> {
  await db
    .prepare(
      `UPDATE shopping_item SET bought_by = NULL, bought_at = NULL, updated_at = ?1
       WHERE id = ?2 AND deleted_at IS NULL AND bought_at IS NOT NULL`,
    )
    .bind(now, itemId)
    .run();
}

// ---------- several items at once (a merged row) ----------
// Each write is one statement, so it is all or nothing: it changes nothing
// unless every item is still live in the party (and, for "I'll get this",
// still free). True when the write happened.

/** Every item live in the party: the guard shared by the writes below. */
const ALL_LIVE = `(SELECT COUNT(*) FROM shopping_item
  WHERE id IN (SELECT value FROM json_each(?1)) AND party_id = ?2 AND deleted_at IS NULL) = json_array_length(?1)`;
const IN_PARTY = "id IN (SELECT value FROM json_each(?1)) AND party_id = ?2 AND deleted_at IS NULL";

/**
 * Sets one state on several items. `bought`: what is already there stays
 * there, by the first person. `getting`: only when nobody else is getting any
 * of them and none is there. `drop`: with `onlyPerson`, only that person's.
 */
export async function setMany(
  db: D1Database,
  partyId: string,
  itemIds: readonly string[],
  action: ShoppingManyAction,
  personId: string,
  onlyPerson: string | null,
  now: number,
): Promise<boolean> {
  const sql: Record<ShoppingManyAction, string> = {
    bought: `UPDATE shopping_item SET bought_by = ?3, bought_at = ?4, updated_at = ?4
      WHERE ${IN_PARTY} AND bought_at IS NULL AND ${ALL_LIVE}`,
    notBought: `UPDATE shopping_item SET bought_by = NULL, bought_at = NULL, updated_at = ?4
      WHERE ${IN_PARTY} AND bought_at IS NOT NULL AND ${ALL_LIVE}`,
    getting: `UPDATE shopping_item SET getting_by = ?3, updated_at = ?4
      WHERE ${IN_PARTY} AND (SELECT COUNT(*) FROM shopping_item WHERE ${IN_PARTY}
        AND bought_at IS NULL AND (getting_by IS NULL OR getting_by = ?3)) = json_array_length(?1)`,
    drop: `UPDATE shopping_item SET getting_by = NULL, updated_at = ?4
      WHERE ${IN_PARTY} AND (?5 IS NULL OR getting_by = ?5) AND ${ALL_LIVE}`,
  };
  // D1 wants exactly as many values as the highest ?N in the statement.
  const values = [JSON.stringify(itemIds), partyId, personId, now, onlyPerson];
  const result = await db.prepare(sql[action]).bind(...values.slice(0, action === "drop" ? 5 : 4)).run();
  if (result.meta.changes > 0) return true;
  // Nothing changed: either everything was already in that state, or the guard refused.
  if (action === "getting") return false;
  return (await db.prepare(`SELECT 1 AS yes WHERE ${ALL_LIVE}`).bind(...values.slice(0, 2)).first()) !== null;
}
