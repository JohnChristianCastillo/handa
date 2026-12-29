// The kitchen: its meals, its shopping list and the ticks. (store/kitchen.ts is
// about who has Kitchen.) Every function takes the id from `kitchenOf` and
// looks only inside that kitchen, so ids from another one find nothing.

import type { CalendarMeal, DayMeal, KitchenItem, KitchenMark, KitchenMeal, KitchenResponse, Visitor } from "../../shared/api";
import type { Scale } from "../../shared/amounts";
import { LIMITS } from "../../shared/rules";
import { newId } from "../lib/crypto";
import { kitchenOn } from "./kitchen";
import { namesById, personRef } from "./people";
import { peopleOf, readableBy, usedKitchen } from "./sharing";

/** The kitchen this person uses: the one they joined, or their own, made the first time. The only place that decides which one that is. */
export async function kitchenOf(db: D1Database, personId: string, now: number): Promise<string> {
  const find = () => db.prepare(`SELECT ${usedKitchen("?1")} AS id`).bind(personId).first<string>("id");
  const existing = await find();
  if (existing) return existing;
  // Two requests at once: the first insert wins, and both read that one.
  await db
    .prepare("INSERT INTO kitchen (id, owner_id, created_at) VALUES (?, ?, ?) ON CONFLICT (owner_id) DO NOTHING")
    .bind(newId(), personId, now)
    .run();
  return (await find())!;
}

/**
 * SQL condition: a meal of this kitchen shows the ingredients of recipe `r`.
 * Wider than reading it: whatever someone in the kitchen puts on the list, the
 * others shop for, also when the recipe is only for its owner. Who gets the
 * recipe itself (its id) is decided by `readableBy`.
 */
function onListOf(kitchenId: string): string {
  return `r.deleted_at IS NULL AND ${kitchenOn("r.person_id")}
    AND (r.shared_at IS NOT NULL OR r.person_id IN (${peopleOf(kitchenId)}))`;
}

/** SQL condition: a live meal that still has to be cooked, also when its day has passed. */
const OPEN = "m.deleted_at IS NULL AND m.done_at IS NULL";

/** SQL condition: an open meal of this kitchen without a day or from today on. */
function current(kitchenId: string, today: string): string {
  return `m.kitchen_id = ${kitchenId} AND ${OPEN} AND (m.day IS NULL OR m.day >= ${today})`;
}

function mealCount(kitchenId: string, today: string): string {
  return `(SELECT COUNT(*) FROM meal m WHERE ${current(kitchenId, today)})`;
}

// ---------- the view ----------

interface MealRow {
  id: string;
  name: string;
  recipe_id: string | null;
  scale: Scale;
  day: string | null;
  title: string | null;
  added_by: string;
  created_at: number;
  updated_at: number;
}

interface MealIngredientRow {
  meal_id: string;
  id: string;
  name: string;
  amount: string | null;
  got_by: string | null;
  got_at: number | null;
}

interface ItemRow {
  id: string;
  name: string;
  amount: string | null;
  added_by: string;
  got_by: string | null;
  got_at: number | null;
  created_at: number;
}

/** Everything the kitchen screens need, for this person: only the recipes they can read have their id. The number of queries never depends on how much is in the kitchen. */
export async function kitchenView(
  env: Pick<Env, "DB" | "PEOPLE">,
  kitchenId: string,
  personId: string,
  today: string,
): Promise<Omit<KitchenResponse, keyof Visitor>> {
  const db = env.DB;
  const [mealResult, ingredientResult, itemResult, pantryResult, ownerResult, peopleResult, inviteResult] = await db.batch([
    db
      .prepare(
        `SELECT m.id, m.name, r.id AS recipe_id, m.scale, m.day, m.title, m.added_by, m.created_at, m.updated_at
         FROM meal m LEFT JOIN own_recipe r ON r.id = m.recipe_id AND ${readableBy("?3")}
         WHERE ${current("?1", "?2")} ORDER BY m.day, m.created_at, m.id`,
      )
      .bind(kitchenId, today, personId),
    db
      .prepare(
        `SELECT m.id AS meal_id, i.id, i.name, i.amount, g.got_by, g.got_at
         FROM meal m JOIN own_recipe r ON r.id = m.recipe_id AND ${onListOf("?1")}
         JOIN own_recipe_ingredient i ON i.recipe_id = r.id
         LEFT JOIN meal_got g ON g.meal_id = m.id AND g.ingredient_id = i.id
         WHERE ${current("?1", "?2")} ORDER BY m.id, i.position`,
      )
      .bind(kitchenId, today),
    db
      .prepare(
        `SELECT id, name, amount, added_by, got_by, got_at, created_at FROM kitchen_item
         WHERE kitchen_id = ? AND deleted_at IS NULL ORDER BY created_at, id`,
      )
      .bind(kitchenId),
    db.prepare("SELECT name_key FROM kitchen_pantry WHERE kitchen_id = ? ORDER BY name_key").bind(kitchenId),
    db.prepare("SELECT owner_id AS id FROM kitchen WHERE id = ?").bind(kitchenId),
    db.prepare(peopleOf("?1")).bind(kitchenId),
    db
      .prepare(
        `SELECT k.owner_id AS id FROM kitchen_invite i JOIN kitchen k ON k.id = i.kitchen_id
         WHERE i.person_id = ? ORDER BY i.created_at, k.id`,
      )
      .bind(personId),
  ]);
  const meals = mealResult!.results as MealRow[];
  const ingredients = ingredientResult!.results as MealIngredientRow[];
  const items = itemResult!.results as ItemRow[];
  const ids = (result: D1Result | undefined) => (result!.results as { id: string }[]).map((row) => row.id);
  const people = ids(peopleResult);
  const invitedBy = ids(inviteResult);

  const names = await namesById(env.PEOPLE, [
    ...people,
    ...invitedBy,
    ...meals.map((row) => row.added_by),
    ...items.map((row) => row.added_by),
    ...[...ingredients, ...items].flatMap((row) => row.got_by ?? []),
  ]);
  const got = (row: { got_by: string | null; got_at: number | null }) => ({
    gotBy: row.got_by ? personRef(names, row.got_by) : null,
    gotAt: row.got_at,
  });
  const byMeal = new Map<string, KitchenMeal["ingredients"]>();
  for (const row of ingredients) {
    const list = byMeal.get(row.meal_id) ?? [];
    list.push({ id: row.id, name: row.name, amount: row.amount, ...got(row) });
    byMeal.set(row.meal_id, list);
  }
  return {
    today,
    meals: meals.map((row) => ({
      id: row.id,
      name: row.name,
      recipeId: row.recipe_id,
      scale: row.scale,
      day: row.day,
      title: row.title,
      ingredients: byMeal.get(row.id) ?? [],
      addedBy: personRef(names, row.added_by),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    })),
    items: items.map(
      (row): KitchenItem => ({
        id: row.id,
        name: row.name,
        amount: row.amount,
        addedBy: personRef(names, row.added_by),
        ...got(row),
        createdAt: row.created_at,
      }),
    ),
    pantry: (pantryResult!.results as { name_key: string }[]).map((row) => row.name_key),
    ownerId: ids(ownerResult)[0]!,
    people: people.map((id) => personRef(names, id)),
    invitedBy: invitedBy.map((id) => personRef(names, id)),
  };
}

// ---------- the calendar ----------

interface CalendarRow {
  id: string;
  name: string;
  day: string;
  title: string | null;
  done_at: number | null;
}

function toCalendarMeal({ id, name, day, title, done_at }: CalendarRow): CalendarMeal {
  return { id, name, day, title, done: done_at !== null };
}

/** The meals on these days, done ones included, and every title used in this kitchen. */
export async function calendarMeals(db: D1Database, kitchenId: string, from: string, to: string): Promise<{ meals: CalendarMeal[]; titles: string[] }> {
  const [meals, titles] = await db.batch([
    db
      .prepare(
        `SELECT id, name, day, title, done_at FROM meal
         WHERE kitchen_id = ? AND deleted_at IS NULL AND day BETWEEN ? AND ? ORDER BY day, created_at, id`,
      )
      .bind(kitchenId, from, to),
    db
      .prepare(
        `SELECT DISTINCT title FROM meal WHERE kitchen_id = ? AND deleted_at IS NULL AND title IS NOT NULL
         ORDER BY title COLLATE NOCASE, title LIMIT 50`,
      )
      .bind(kitchenId),
  ]);
  return {
    meals: (meals!.results as CalendarRow[]).map(toCalendarMeal),
    titles: (titles!.results as { title: string }[]).map((row) => row.title),
  };
}

/** The meals of one day to cook from, done ones included. Ingredients and the rest of a recipe follow the same two rules as in `kitchenView`. */
export async function dayMeals(db: D1Database, kitchenId: string, personId: string, day: string): Promise<DayMeal[]> {
  const onDay = "m.kitchen_id = ?1 AND m.deleted_at IS NULL AND m.day = ?2";
  const [mealResult, ingredientResult] = await db.batch([
    db
      .prepare(
        `SELECT m.id, m.name, m.day, m.title, m.done_at, m.scale, r.id AS recipe_id, r.url, r.body, r.photo_id
         FROM meal m LEFT JOIN own_recipe r ON r.id = m.recipe_id AND ${readableBy("?3")}
         WHERE ${onDay} ORDER BY m.created_at, m.id`,
      )
      .bind(kitchenId, day, personId),
    db
      .prepare(
        `SELECT m.id AS meal_id, i.id, i.name, i.amount
         FROM meal m JOIN own_recipe r ON r.id = m.recipe_id AND ${onListOf("?1")}
         JOIN own_recipe_ingredient i ON i.recipe_id = r.id
         WHERE ${onDay} ORDER BY m.id, i.position`,
      )
      .bind(kitchenId, day),
  ]);
  type Row = CalendarRow & { scale: Scale; recipe_id: string | null; url: string | null; body: string | null; photo_id: string | null };
  const byMeal = new Map<string, DayMeal["ingredients"]>();
  for (const { meal_id, id, name, amount } of ingredientResult!.results as MealIngredientRow[]) {
    const list = byMeal.get(meal_id) ?? [];
    list.push({ id, name, amount });
    byMeal.set(meal_id, list);
  }
  return (mealResult!.results as Row[]).map((row) => ({
    ...toCalendarMeal(row),
    scale: row.scale,
    ingredients: byMeal.get(row.id) ?? [],
    recipe: row.recipe_id ? { id: row.recipe_id, url: row.url, body: row.body, photoId: row.photo_id } : null,
  }));
}

// ---------- meals ----------

export type NewMeal = ({ recipeId: string } | { name: string }) & { day: string; scale: Scale; title: string | null };

/**
 * Plans a meal on a day: a recipe this person can read, or only a name. A day in
 * the past does not count towards the kitchen's limit, but no day holds more
 * than that either. Null when it was added.
 */
export async function addMeal(
  db: D1Database,
  kitchenId: string,
  meal: NewMeal,
  personId: string,
  today: string,
  now: number,
): Promise<"not_found" | "too_many_meals" | null> {
  const recipeId = "recipeId" in meal ? meal.recipeId : null;
  const room = `(?3 < ?2 OR ${mealCount("?1", "?2")} < ${LIMITS.mealsPerKitchen})
    AND (SELECT COUNT(*) FROM meal d WHERE d.kitchen_id = ?1 AND d.day = ?3 AND d.deleted_at IS NULL) < ${LIMITS.mealsPerKitchen}`;
  const from = recipeId ? `r.id, r.name, ?4, ?3, ?5, ?6, ?7, ?7 FROM own_recipe r WHERE r.id = ?9 AND ${readableBy("?6")} AND` : "NULL, ?9, ?4, ?3, ?5, ?6, ?7, ?7 WHERE";
  const { meta } = await db
    .prepare(
      `INSERT INTO meal (id, kitchen_id, recipe_id, name, scale, day, title, added_by, created_at, updated_at)
       SELECT ?8, ?1, ${from} ${room}`,
    )
    .bind(kitchenId, today, meal.day, meal.scale, meal.title, personId, now, newId(), "recipeId" in meal ? meal.recipeId : meal.name)
    .run();
  if (meta.changes > 0) return null;
  if (!recipeId) return "too_many_meals";
  const readable = await db.prepare(`SELECT 1 AS yes FROM own_recipe r WHERE r.id = ?1 AND ${readableBy("?2")}`).bind(recipeId, personId).first();
  return readable ? "too_many_meals" : "not_found";
}

/**
 * Puts a recipe this person can read on the list as a meal without a day. Already there stays as it
 * is. The rule and the limit are part of the insert. Null when it is on the list.
 */
export async function tickRecipe(
  db: D1Database,
  kitchenId: string,
  recipeId: string,
  personId: string,
  today: string,
  now: number,
): Promise<"not_found" | "too_many_meals" | null> {
  const { meta } = await db
    .prepare(
      `INSERT INTO meal (id, kitchen_id, recipe_id, name, added_by, created_at, updated_at)
       SELECT ?4, ?1, r.id, r.name, ?5, ?6, ?6 FROM own_recipe r
       WHERE r.id = ?3 AND ${readableBy("?5")} AND ${mealCount("?1", "?2")} < ${LIMITS.mealsPerKitchen}
       ON CONFLICT DO NOTHING`,
    )
    .bind(kitchenId, today, recipeId, newId(), personId, now)
    .run();
  if (meta.changes > 0) return null;
  const why = await db
    .prepare(
      `SELECT EXISTS (SELECT 1 FROM own_recipe r WHERE r.id = ?2 AND ${readableBy("?3")}) AS readable,
         EXISTS (SELECT 1 FROM meal m WHERE m.kitchen_id = ?1 AND m.recipe_id = ?2 AND m.day IS NULL AND ${OPEN}) AS on_list`,
    )
    .bind(kitchenId, recipeId, personId)
    .first<{ readable: number; on_list: number }>();
  if (!why?.readable) return "not_found";
  return why.on_list ? null : "too_many_meals";
}

/** Takes a recipe off the list. The same recipe planned on a day stays. */
export async function untickRecipe(db: D1Database, kitchenId: string, recipeId: string, now: number): Promise<void> {
  await db
    .prepare(
      `UPDATE meal AS m SET deleted_at = ?3, updated_at = ?3
       WHERE m.kitchen_id = ?1 AND m.recipe_id = ?2 AND m.day IS NULL AND ${OPEN}`,
    )
    .bind(kitchenId, recipeId, now)
    .run();
}

/**
 * Gives the open meals of a recipe its new name, unless someone named the meal
 * themselves. To run in the batch that saves the recipe, before the recipe
 * itself: it needs the old name and version `from`. A kitchen that no
 * longer shows the recipe's ingredients keeps the old name and never learns the new one.
 */
export function renameMealsStatement(db: D1Database, recipeId: string, from: number, name: string, now: number): D1PreparedStatement {
  return db
    .prepare(
      `UPDATE meal AS m SET name = ?3, updated_at = ?4
       WHERE m.recipe_id = ?1 AND ${OPEN} AND m.name <> ?3
         AND EXISTS (SELECT 1 FROM own_recipe r WHERE r.id = ?1 AND r.updated_at = ?2 AND r.name = m.name AND ${onListOf("m.kitchen_id")})`,
    )
    .bind(recipeId, from, name, now);
}

export interface MealChanges {
  name?: string;
  scale?: Scale;
  day?: string | null;
  title?: string | null;
}

/**
 * Changes only the fields given on an open meal. Refused when taking the day
 * off would put a recipe on the list twice, or when a meal from the past comes
 * back into a full kitchen.
 */
export async function updateMeal(
  db: D1Database,
  kitchenId: string,
  mealId: string,
  changes: MealChanges,
  today: string,
  now: number,
): Promise<"not_found" | "already_on_list" | "too_many_meals" | null> {
  const twice = `EXISTS (SELECT 1 FROM meal o WHERE o.kitchen_id = ?1 AND o.recipe_id = m.recipe_id AND o.id <> m.id
    AND o.day IS NULL AND o.done_at IS NULL AND o.deleted_at IS NULL)`;
  const { meta } = await db
    .prepare(
      `UPDATE meal AS m SET
         name = COALESCE(?4, name),
         scale = COALESCE(?5, scale),
         day = CASE WHEN ?6 THEN ?7 ELSE day END,
         title = CASE WHEN ?8 THEN ?9 ELSE title END,
         updated_at = ?10
       WHERE m.id = ?3 AND m.kitchen_id = ?1 AND ${OPEN}
         AND (NOT ?6 OR ?7 IS NOT NULL OR NOT ${twice})
         AND (NOT ?6 OR ?7 < ?2 OR m.day IS NULL OR m.day >= ?2 OR ${mealCount("?1", "?2")} < ${LIMITS.mealsPerKitchen})`,
    )
    .bind(
      kitchenId,
      today,
      mealId,
      changes.name ?? null,
      changes.scale ?? null,
      changes.day !== undefined ? 1 : 0,
      changes.day ?? null,
      changes.title !== undefined ? 1 : 0,
      changes.title ?? null,
      now,
    )
    .run();
  if (meta.changes > 0) return null;
  const why = await db
    .prepare(`SELECT ${twice} AS twice FROM meal m WHERE m.id = ?2 AND m.kitchen_id = ?1 AND ${OPEN}`)
    .bind(kitchenId, mealId)
    .first<{ twice: number }>();
  if (!why) return "not_found";
  return changes.day === null && why.twice ? "already_on_list" : "too_many_meals";
}

/** Removes a meal, done or not. False when it was not there. */
export async function deleteMeal(db: D1Database, kitchenId: string, mealId: string, now: number): Promise<boolean> {
  const { meta } = await db
    .prepare("UPDATE meal SET deleted_at = ?3, updated_at = ?3 WHERE id = ?2 AND kitchen_id = ?1 AND deleted_at IS NULL")
    .bind(kitchenId, mealId, now)
    .run();
  return meta.changes > 0;
}

/** "Done cooking": off the list, but kept with its day; without one it gets today's. Saying it twice is fine. */
export async function finishMeal(db: D1Database, kitchenId: string, mealId: string, today: string, now: number): Promise<boolean> {
  const { meta } = await db
    .prepare(
      `UPDATE meal SET day = COALESCE(day, ?3), updated_at = CASE WHEN done_at IS NULL THEN ?4 ELSE updated_at END,
         done_at = COALESCE(done_at, ?4)
       WHERE id = ?2 AND kitchen_id = ?1 AND deleted_at IS NULL`,
    )
    .bind(kitchenId, mealId, today, now)
    .run();
  return meta.changes > 0;
}

// ---------- hand-added items ----------

/** False when the list is full; the limit is part of the insert. */
export async function addKitchenItem(
  db: D1Database,
  kitchenId: string,
  item: { name: string; amount: string | null },
  personId: string,
  now: number,
): Promise<boolean> {
  const { meta } = await db
    .prepare(
      `INSERT INTO kitchen_item (id, kitchen_id, name, amount, added_by, created_at, updated_at)
       SELECT ?2, ?1, ?3, ?4, ?5, ?6, ?6
       WHERE (SELECT COUNT(*) FROM kitchen_item WHERE kitchen_id = ?1 AND deleted_at IS NULL) < ${LIMITS.itemsPerKitchen}`,
    )
    .bind(kitchenId, newId(), item.name, item.amount, personId, now)
    .run();
  return meta.changes > 0;
}

/** Changes only the fields given; a null amount clears it. False when the item is not there. */
export async function updateKitchenItem(
  db: D1Database,
  kitchenId: string,
  itemId: string,
  changes: { name?: string; amount?: string | null },
  now: number,
): Promise<boolean> {
  const { meta } = await db
    .prepare(
      `UPDATE kitchen_item SET name = COALESCE(?3, name), amount = CASE WHEN ?4 THEN ?5 ELSE amount END, updated_at = ?6
       WHERE id = ?2 AND kitchen_id = ?1 AND deleted_at IS NULL`,
    )
    .bind(kitchenId, itemId, changes.name ?? null, changes.amount !== undefined ? 1 : 0, changes.amount ?? null, now)
    .run();
  return meta.changes > 0;
}

export async function deleteKitchenItem(db: D1Database, kitchenId: string, itemId: string, now: number): Promise<boolean> {
  const { meta } = await db
    .prepare("UPDATE kitchen_item SET deleted_at = ?3, updated_at = ?3 WHERE id = ?2 AND kitchen_id = ?1 AND deleted_at IS NULL")
    .bind(kitchenId, itemId, now)
    .run();
  return meta.changes > 0;
}

/** "Clear what you have": the hand-added items that are ticked. */
export async function clearGotItems(db: D1Database, kitchenId: string, now: number): Promise<void> {
  await db
    .prepare(
      `UPDATE kitchen_item SET deleted_at = ?2, updated_at = ?2
       WHERE kitchen_id = ?1 AND deleted_at IS NULL AND got_at IS NOT NULL`,
    )
    .bind(kitchenId, now)
    .run();
}

// ---------- ticks ----------

/** What a mark is about, to compare two marks. */
function markKey(mark: KitchenMark): string {
  return "itemId" in mark ? JSON.stringify([mark.itemId]) : JSON.stringify([mark.mealId, mark.ingredientId]);
}

/**
 * Sets many ticks at once. Each says how it should be, so repeating them is
 * harmless; what someone already has stays theirs. Marks for something that is
 * not in this kitchen, or no longer there, are returned and do not stop the
 * rest. Two marks for the same thing: the last one counts.
 */
export async function setGot(
  db: D1Database,
  kitchenId: string,
  marks: readonly KitchenMark[],
  personId: string,
  now: number,
): Promise<KitchenMark[]> {
  const wanted = [...new Map(marks.map((mark) => [markKey(mark), mark])).values()];
  if (wanted.length === 0) return [];
  const json = JSON.stringify(wanted);
  // CROSS JOIN keeps this order: look up each mark, instead of comparing every
  // ingredient in the kitchen with every mark.
  const meals = `json_each(?2) j CROSS JOIN meal m ON m.id = j.value ->> 'mealId'
    CROSS JOIN own_recipe r ON r.id = m.recipe_id AND ${onListOf("?1")}
    CROSS JOIN own_recipe_ingredient i ON i.id = j.value ->> 'ingredientId' AND i.recipe_id = r.id
    WHERE m.kitchen_id = ?1 AND ${OPEN}`;
  const items = `json_each(?2) j CROSS JOIN kitchen_item t ON t.id = j.value ->> 'itemId'
    WHERE t.kitchen_id = ?1 AND t.deleted_at IS NULL`;
  const [found] = await db.batch([
    db.prepare(`SELECT j.key AS place FROM ${meals} UNION ALL SELECT j.key FROM ${items}`).bind(kitchenId, json),
    db
      .prepare(
        `INSERT INTO meal_got (meal_id, ingredient_id, got_by, got_at)
         SELECT m.id, i.id, ?3, ?4 FROM ${meals} AND j.value ->> 'got' ON CONFLICT DO NOTHING`,
      )
      .bind(kitchenId, json, personId, now),
    db
      .prepare(
        `DELETE FROM meal_got WHERE (meal_id, ingredient_id) IN (SELECT m.id, i.id FROM ${meals} AND NOT j.value ->> 'got')`,
      )
      .bind(kitchenId, json),
    db
      .prepare(
        `UPDATE kitchen_item SET got_by = ?3, got_at = ?4, updated_at = ?4
         WHERE got_at IS NULL AND id IN (SELECT t.id FROM ${items} AND j.value ->> 'got')`,
      )
      .bind(kitchenId, json, personId, now),
    db
      .prepare(
        `UPDATE kitchen_item SET got_by = NULL, got_at = NULL, updated_at = ?3
         WHERE got_at IS NOT NULL AND id IN (SELECT t.id FROM ${items} AND NOT j.value ->> 'got')`,
      )
      .bind(kitchenId, json, now),
  ]);
  const done = new Set((found!.results as { place: number }[]).map((row) => row.place));
  return wanted.filter((_, index) => !done.has(index));
}

// ---------- usually at home ----------

export async function setAtHome(db: D1Database, kitchenId: string, nameKey: string, atHome: boolean): Promise<void> {
  await db
    .prepare(
      atHome
        ? "INSERT INTO kitchen_pantry (kitchen_id, name_key) VALUES (?, ?) ON CONFLICT DO NOTHING"
        : "DELETE FROM kitchen_pantry WHERE kitchen_id = ? AND name_key = ?",
    )
    .bind(kitchenId, nameKey)
    .run();
}
