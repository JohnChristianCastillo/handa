// The DB database: parties, guests, dish ideas and claims. Person ids are plain
// text; names come from the PEOPLE database in one extra query.

import type { AdminPartySummary, CalendarParty, Idea, MyParty, Party, PartyView, PersonRef } from "../../shared/api";
import { brusselsParts } from "../../shared/dates";
import { THEMES, type Course, type IdeaFacts, type Theme } from "../../shared/rules";
import { newId } from "../lib/crypto";
import { allNames, personRef as ref } from "./people";
import {
  ingredientStatements,
  shoppingStatement,
  toShoppingItems,
  type IngredientInput,
  type ShoppingRow,
} from "./shopping";

interface PartyRow {
  id: string;
  name: string;
  starts_at: number;
  lock_at: number;
  theme: string;
}

const PARTY_COLUMNS = "p.id, p.name, p.starts_at, p.lock_at, p.theme";

function toParty(row: PartyRow): Party {
  return {
    id: row.id,
    name: row.name,
    startsAt: row.starts_at,
    lockAt: row.lock_at,
    theme: (THEMES as readonly string[]).includes(row.theme) ? (row.theme as Theme) : "everyday",
  };
}

function partyStatement(db: D1Database, partyId: string): D1PreparedStatement {
  return db.prepare(`SELECT ${PARTY_COLUMNS} FROM party p WHERE p.id = ?`).bind(partyId);
}

export async function getParty(db: D1Database, partyId: string): Promise<Party | null> {
  const row = await partyStatement(db, partyId).first<PartyRow>();
  return row ? toParty(row) : null;
}

function guestStatement(db: D1Database, partyId: string, personId: string): D1PreparedStatement {
  return db.prepare("SELECT 1 AS yes FROM party_guest WHERE party_id = ? AND person_id = ? AND removed_at IS NULL").bind(partyId, personId);
}

export async function isGuest(db: D1Database, partyId: string, personId: string): Promise<boolean> {
  return (await guestStatement(db, partyId, personId).first()) !== null;
}

/** The party, when this person is a guest of it. */
export async function getPartyOf(db: D1Database, partyId: string, personId: string): Promise<Party | null> {
  const [party, guest] = await db.batch([partyStatement(db, partyId), guestStatement(db, partyId, personId)]);
  const row = party!.results[0] as PartyRow | undefined;
  return row && guest!.results.length > 0 ? toParty(row) : null;
}

interface IdeaRow {
  id: string;
  name: string;
  course: Course;
  note: string | null;
  suggested_by: string;
  photo_id: string | null;
  has_recipe: number;
  created_at: number;
}

/** The shared order of dishes in a course; see migrations/0005_dish_order.sql. */
const DISH_ORDER = "COALESCE(sort_order, created_at), id";

/** Everything in a party that its guests may see. */
export async function partyView(env: Env, partyId: string, now: number): Promise<PartyView | null> {
  const rows = env.DB.batch([
    partyStatement(env.DB, partyId),
    env.DB.prepare("SELECT person_id FROM party_guest WHERE party_id = ? AND removed_at IS NULL ORDER BY created_at").bind(
      partyId,
    ),
    env.DB.prepare(
      `SELECT id, name, course, note, suggested_by, photo_id, created_at,
         EXISTS (SELECT 1 FROM recipe r WHERE r.dish_id = party_dish.dish_id) AS has_recipe
       FROM party_dish WHERE party_id = ? AND deleted_at IS NULL ORDER BY ${DISH_ORDER}`,
    ).bind(partyId),
    env.DB.prepare(
      `SELECT c.party_dish_id, c.person_id FROM claim c JOIN party_dish d ON d.id = c.party_dish_id
       WHERE d.party_id = ? AND d.deleted_at IS NULL AND c.ended_at IS NULL ORDER BY c.created_at, c.id`,
    ).bind(partyId),
    shoppingStatement(env.DB, partyId),
  ]);
  const [[partyRows, guests, ideas, claims, shopping], names] = await Promise.all([rows, allNames(env.PEOPLE)]);
  const partyRow = partyRows!.results[0] as PartyRow | undefined;
  if (!partyRow) return null;
  const guestIds = (guests!.results as { person_id: string }[]).map((row) => row.person_id);
  const ideaRows = ideas!.results as IdeaRow[];
  const claimRows = claims!.results as { party_dish_id: string; person_id: string }[];
  const shoppingRows = shopping!.results as ShoppingRow[];

  const cooks = new Map<string, PersonRef[]>();
  for (const row of claimRows) {
    const list = cooks.get(row.party_dish_id) ?? [];
    list.push(ref(names, row.person_id));
    cooks.set(row.party_dish_id, list);
  }
  return {
    party: toParty(partyRow),
    guests: guestIds.map((id) => ref(names, id)).sort((a, b) => a.name.localeCompare(b.name)),
    ideas: ideaRows.map(
      (row): Idea => ({
        id: row.id,
        name: row.name,
        course: row.course,
        note: row.note,
        suggestedBy: ref(names, row.suggested_by),
        cooks: cooks.get(row.id) ?? [],
        photoId: row.photo_id,
        hasRecipe: row.has_recipe === 1,
        createdAt: row.created_at,
      }),
    ),
    shopping: toShoppingItems(shoppingRows, names),
    now,
  };
}

export async function listParties(db: D1Database): Promise<AdminPartySummary[]> {
  const { results } = await db
    .prepare(
      `SELECT ${PARTY_COLUMNS},
         (SELECT COUNT(*) FROM party_guest g WHERE g.party_id = p.id AND g.removed_at IS NULL) AS guest_count,
         (SELECT COUNT(*) FROM party_dish d WHERE d.party_id = p.id AND d.deleted_at IS NULL) AS idea_count
       FROM party p ORDER BY p.starts_at DESC`,
    )
    .all<PartyRow & { guest_count: number; idea_count: number }>();
  return results.map((row) => ({ ...toParty(row), guestCount: row.guest_count, ideaCount: row.idea_count }));
}

export interface PartyInput {
  name: string;
  startsAt: number;
  lockAt: number;
  theme: Theme;
}

export async function createParty(db: D1Database, input: PartyInput, now: number): Promise<string> {
  const id = newId();
  await db
    .prepare(
      `INSERT INTO party (id, name, starts_at, lock_at, theme, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(id, input.name, input.startsAt, input.lockAt, input.theme, now, now)
    .run();
  return id;
}

export async function updateParty(db: D1Database, partyId: string, input: PartyInput, now: number): Promise<void> {
  await db
    .prepare("UPDATE party SET name = ?, starts_at = ?, lock_at = ?, theme = ?, updated_at = ? WHERE id = ?")
    .bind(input.name, input.startsAt, input.lockAt, input.theme, now, partyId)
    .run();
}

/**
 * Makes exactly these people the guests. Unticked guests lose their claims and
 * what they were getting in this party; ticking them again later brings them
 * back without either.
 */
export async function setGuests(db: D1Database, partyId: string, personIds: readonly string[], now: number): Promise<void> {
  const ids = JSON.stringify(personIds);
  await db.batch([
    db
      .prepare(
        `UPDATE claim SET ended_at = ? WHERE ended_at IS NULL
         AND party_dish_id IN (SELECT id FROM party_dish WHERE party_id = ?)
         AND person_id IN (SELECT person_id FROM party_guest WHERE party_id = ? AND removed_at IS NULL)
         AND person_id NOT IN (SELECT value FROM json_each(?))`,
      )
      .bind(now, partyId, partyId, ids),
    // Unticked guests keep the items they added, but no longer get anything still to buy.
    db
      .prepare(
        `UPDATE shopping_item SET getting_by = NULL, updated_at = ?
         WHERE party_id = ? AND deleted_at IS NULL AND bought_at IS NULL AND getting_by IS NOT NULL
         AND getting_by NOT IN (SELECT value FROM json_each(?))`,
      )
      .bind(now, partyId, ids),
    db
      .prepare(
        `UPDATE party_guest SET removed_at = ? WHERE party_id = ? AND removed_at IS NULL
         AND person_id NOT IN (SELECT value FROM json_each(?))`,
      )
      .bind(now, partyId, ids),
    db
      .prepare(
        `INSERT INTO party_guest (party_id, person_id, created_at)
         SELECT ?, value, ? FROM json_each(?) WHERE true
         ON CONFLICT (party_id, person_id) DO UPDATE SET removed_at = NULL`,
      )
      .bind(partyId, now, ids),
  ]);
}

/**
 * Unticks a removed person from every party that has not started yet, which
 * ends their claims there and clears what they were getting. Their ideas and
 * shopping items stay, and parties that have started keep them as they were.
 */
export async function untickFromUpcoming(db: D1Database, personId: string, now: number): Promise<void> {
  await db.batch([
    db
      .prepare(
        `UPDATE claim SET ended_at = ?1 WHERE person_id = ?2 AND ended_at IS NULL
         AND party_dish_id IN (SELECT d.id FROM party_dish d JOIN party p ON p.id = d.party_id WHERE p.starts_at > ?1)`,
      )
      .bind(now, personId),
    db
      .prepare(
        `UPDATE shopping_item SET getting_by = NULL, updated_at = ?1
         WHERE getting_by = ?2 AND deleted_at IS NULL AND bought_at IS NULL
         AND party_id IN (SELECT id FROM party WHERE starts_at > ?1)`,
      )
      .bind(now, personId),
    db
      .prepare(
        `UPDATE party_guest SET removed_at = ?1 WHERE person_id = ?2 AND removed_at IS NULL
         AND party_id IN (SELECT id FROM party WHERE starts_at > ?1)`,
      )
      .bind(now, personId),
  ]);
}

/** The facts the rules need about one idea in a party, or null. */
export async function ideaFacts(db: D1Database, partyId: string, ideaId: string): Promise<IdeaFacts | null> {
  const [idea, claims] = await db.batch([
    db
      .prepare("SELECT suggested_by FROM party_dish WHERE id = ? AND party_id = ? AND deleted_at IS NULL")
      .bind(ideaId, partyId),
    db.prepare("SELECT person_id FROM claim WHERE party_dish_id = ? AND ended_at IS NULL").bind(ideaId),
  ]);
  const row = idea!.results[0] as { suggested_by: string } | undefined;
  if (!row) return null;
  return {
    suggestedBy: row.suggested_by,
    cookIds: (claims!.results as { person_id: string }[]).map((claim) => claim.person_id),
  };
}

/** The live ideas of one course in a party, in their shown order. */
export async function courseIdeaIds(db: D1Database, partyId: string, course: Course): Promise<string[]> {
  const rows = await db
    .prepare(`SELECT id FROM party_dish WHERE party_id = ? AND course = ? AND deleted_at IS NULL ORDER BY ${DISH_ORDER}`)
    .bind(partyId, course)
    .all<{ id: string }>();
  return rows.results.map((row) => row.id);
}

/**
 * Puts the given ideas of a course in this order. Every id must be a live idea
 * of that course, once; live ideas missing from the list (added meanwhile)
 * keep no value and follow them. Not an edit: `updated_at` stays. False when
 * the list does not fit the course, and then nothing changes.
 */
export async function reorderCourse(db: D1Database, partyId: string, course: Course, ids: readonly string[]): Promise<boolean> {
  const live = new Set(await courseIdeaIds(db, partyId, course));
  if (new Set(ids).size !== ids.length || ids.some((id) => !live.has(id))) return false;
  // The course is checked again in the write, in case an idea moves meanwhile.
  await db.batch(
    ids.map((id, index) =>
      db
        .prepare("UPDATE party_dish SET sort_order = ? WHERE id = ? AND party_id = ? AND course = ? AND deleted_at IS NULL")
        .bind(index, id, partyId, course),
    ),
  );
  return true;
}

export async function liveIdeaCount(db: D1Database, partyId: string): Promise<number> {
  const row = await db
    .prepare("SELECT COUNT(*) AS n FROM party_dish WHERE party_id = ? AND deleted_at IS NULL")
    .bind(partyId)
    .first<{ n: number }>();
  return row?.n ?? 0;
}

export interface IdeaInput {
  name: string;
  course: Course;
  note: string | null;
}

/**
 * Adds a dish and its idea in the party, with its ingredients and recipe, all or nothing.
 * With `cook`, that person takes it at once.
 */
export async function addIdea(
  db: D1Database,
  partyId: string,
  input: IdeaInput,
  suggestedBy: string,
  cook: string | null,
  now: number,
  ingredients: readonly IngredientInput[] = [],
  recipe: { url: string | null; body: string | null } = { url: null, body: null },
): Promise<string> {
  const dishId = newId();
  const ideaId = newId();
  const statements = [
    db
      .prepare("INSERT INTO dish (id, name, course, created_by, created_at) VALUES (?, ?, ?, ?, ?)")
      .bind(dishId, input.name, input.course, suggestedBy, now),
    db
      .prepare(
        `INSERT INTO party_dish (id, party_id, dish_id, name, course, note, suggested_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(ideaId, partyId, dishId, input.name, input.course, input.note, suggestedBy, now, now),
  ];
  if (cook) statements.push(claimStatement(db, ideaId, cook, now));
  statements.push(...ingredientStatements(db, partyId, ideaId, ingredients, suggestedBy, now));
  if (recipe.url !== null || recipe.body !== null) {
    statements.push(
      db
        .prepare("INSERT INTO recipe (dish_id, url, body, updated_by, updated_at) VALUES (?, ?, ?, ?, ?)")
        .bind(dishId, recipe.url, recipe.body, suggestedBy, now),
    );
  }
  await db.batch(statements);
  return ideaId;
}

/**
 * Only the author may change an idea, and only while nobody else has taken it.
 * The check sits in the write itself, so a claim arriving at the same moment
 * cannot slip through.
 */
const AUTHOR_GUARD = `AND suggested_by = ?1
  AND NOT EXISTS (SELECT 1 FROM claim WHERE party_dish_id = party_dish.id AND ended_at IS NULL AND person_id != ?1)`;

/**
 * Edits the party's copy of the idea. With `authorId`, only if the author guard
 * still holds. A new course puts it at the end of that course.
 */
export async function updateIdea(
  db: D1Database,
  ideaId: string,
  input: Partial<IdeaInput>,
  now: number,
  authorId: string | null,
): Promise<boolean> {
  const result = await db
    .prepare(
      `UPDATE party_dish SET
         name = COALESCE(?2, name),
         course = COALESCE(?3, course),
         sort_order = CASE WHEN ?3 IS NOT NULL AND ?3 != course THEN ?6 ELSE sort_order END,
         note = CASE WHEN ?4 THEN ?5 ELSE note END,
         updated_at = ?6
       WHERE id = ?7 AND deleted_at IS NULL ${authorId ? AUTHOR_GUARD : "AND ?1 IS NULL"}`,
    )
    .bind(
      authorId,
      input.name ?? null,
      input.course ?? null,
      input.note !== undefined ? 1 : 0,
      input.note ?? null,
      now,
      ideaId,
    )
    .run();
  return result.meta.changes > 0;
}

/**
 * Deletes an idea and ends its claims. Its ingredients that nobody has or is
 * getting go too; the others stay on the list without the dish. With
 * `authorId`, only if the author guard still holds. Returns null when nothing
 * was deleted, else the photo the idea had, whose files the caller deletes.
 */
export async function deleteIdea(
  db: D1Database,
  ideaId: string,
  now: number,
  authorId: string | null,
): Promise<{ photoId: string | null } | null> {
  const [photo, deleted] = await db.batch([
    db.prepare("SELECT photo_id FROM party_dish WHERE id = ? AND deleted_at IS NULL").bind(ideaId),
    db
      .prepare(
        `UPDATE party_dish SET deleted_at = ?2, updated_at = ?2, photo_id = NULL
         WHERE id = ?3 AND deleted_at IS NULL ${authorId ? AUTHOR_GUARD : "AND ?1 IS NULL"}`,
      )
      .bind(authorId, now, ideaId),
    db
      .prepare(
        `UPDATE claim SET ended_at = ? WHERE party_dish_id = ? AND ended_at IS NULL
         AND EXISTS (SELECT 1 FROM party_dish WHERE id = ? AND deleted_at IS NOT NULL)`,
      )
      .bind(now, ideaId, ideaId),
    db
      .prepare(
        `UPDATE shopping_item SET deleted_at = ?1, updated_at = ?1
         WHERE party_dish_id = ?2 AND deleted_at IS NULL AND bought_at IS NULL AND getting_by IS NULL
         AND EXISTS (SELECT 1 FROM party_dish WHERE id = ?2 AND deleted_at IS NOT NULL)`,
      )
      .bind(now, ideaId),
    db
      .prepare(
        `UPDATE shopping_item SET party_dish_id = NULL, updated_at = ?1 WHERE party_dish_id = ?2
         AND EXISTS (SELECT 1 FROM party_dish WHERE id = ?2 AND deleted_at IS NOT NULL)`,
      )
      .bind(now, ideaId),
  ]);
  if (deleted!.meta.changes === 0) return null;
  const row = photo!.results[0] as { photo_id: string | null } | undefined;
  return { photoId: row?.photo_id ?? null };
}

/** Takes a dish. Taking it again changes nothing; several cooks are fine. */
function claimStatement(db: D1Database, ideaId: string, personId: string, now: number): D1PreparedStatement {
  return db
    .prepare(
      `INSERT OR IGNORE INTO claim (id, party_dish_id, person_id, created_at)
       SELECT ?, id, ?, ? FROM party_dish WHERE id = ? AND deleted_at IS NULL`,
    )
    .bind(newId(), personId, now, ideaId);
}

export async function claim(db: D1Database, ideaId: string, personId: string, now: number): Promise<void> {
  await claimStatement(db, ideaId, personId, now).run();
}

/** Backs out of a dish. Not having taken it changes nothing. */
export async function unclaim(db: D1Database, ideaId: string, personId: string, now: number): Promise<void> {
  await db
    .prepare("UPDATE claim SET ended_at = ? WHERE party_dish_id = ? AND person_id = ? AND ended_at IS NULL")
    .bind(now, ideaId, personId)
    .run();
}

/** Every party this person is a guest of, with the dishes they make in it. */
export async function myParties(db: D1Database, personId: string): Promise<MyParty[]> {
  const [parties, dishes] = await db.batch([
    db
      .prepare(
        `SELECT ${PARTY_COLUMNS} FROM party p JOIN party_guest g ON g.party_id = p.id
         WHERE g.person_id = ? AND g.removed_at IS NULL ORDER BY p.starts_at`,
      )
      .bind(personId),
    db
      .prepare(
        `SELECT d.id, d.party_id, d.name, d.course FROM claim c JOIN party_dish d ON d.id = c.party_dish_id
         WHERE c.person_id = ? AND c.ended_at IS NULL AND d.deleted_at IS NULL ORDER BY d.created_at, d.id`,
      )
      .bind(personId),
  ]);
  const byParty = new Map<string, MyParty["myDishes"]>();
  for (const row of dishes!.results as { id: string; party_id: string; name: string; course: Course }[]) {
    const list = byParty.get(row.party_id) ?? [];
    list.push({ id: row.id, name: row.name, course: row.course });
    byParty.set(row.party_id, list);
  }
  return (parties!.results as PartyRow[]).map((row) => ({ ...toParty(row), myDishes: byParty.get(row.id) ?? [] }));
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** The parties this person is a guest of that start on one of these days in Brussels. */
export async function partiesOnDays(db: D1Database, personId: string, from: string, to: string): Promise<CalendarParty[]> {
  // A day wider on both sides than in UTC; the exact day is compared below.
  const { results } = await db
    .prepare(
      `SELECT ${PARTY_COLUMNS} FROM party p JOIN party_guest g ON g.party_id = p.id
       WHERE g.person_id = ? AND g.removed_at IS NULL AND p.starts_at BETWEEN ? AND ? ORDER BY p.starts_at, p.id`,
    )
    .bind(personId, Date.parse(`${from}T00:00:00Z`) - DAY_MS, Date.parse(`${to}T00:00:00Z`) + 2 * DAY_MS)
    .all<PartyRow>();
  return results
    .map((row) => {
      const { id, name, theme, startsAt } = toParty(row);
      return { id, name, theme, startsAt, day: brusselsParts(startsAt).date };
    })
    .filter(({ day }) => day >= from && day <= to);
}
