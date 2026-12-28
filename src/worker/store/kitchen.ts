// Who has Kitchen, and how many recipes they may have. Kept in DB and not in
// PEOPLE, because it is only about Handa.

import type { AdminPerson } from "../../shared/api";

/** SQL condition: this person id has Kitchen now. Give it a column or a parameter such as "?1". */
export function kitchenOn(personId: string): string {
  return `EXISTS (SELECT 1 FROM kitchen_access k WHERE k.person_id = ${personId} AND k.off_at IS NULL)`;
}

export async function hasKitchen(db: D1Database, personId: string): Promise<boolean> {
  return (await db.prepare(`SELECT 1 AS yes WHERE ${kitchenOn("?1")}`).bind(personId).first()) !== null;
}

/** Switches Kitchen on. Someone who had it before gets everything back, their limit included. */
export async function switchKitchenOn(db: D1Database, personId: string, now: number): Promise<void> {
  await db
    .prepare(
      `INSERT INTO kitchen_access (person_id, given_at) VALUES (?1, ?2)
       ON CONFLICT (person_id) DO UPDATE SET given_at = excluded.given_at, off_at = NULL
       WHERE kitchen_access.off_at IS NOT NULL`,
    )
    .bind(personId, now)
    .run();
}

/** Ends all sharing of someone who loses Kitchen: they leave, the people in their own kitchen go back to theirs, and invitations end. */
function endSharing(db: D1Database, personId: string): D1PreparedStatement[] {
  return ["kitchen_member", "kitchen_invite"].map((table) =>
    db.prepare(`DELETE FROM ${table} WHERE person_id = ?1 OR kitchen_id IN (SELECT id FROM kitchen WHERE owner_id = ?1)`).bind(personId),
  );
}

export async function switchKitchenOff(db: D1Database, personId: string, now: number): Promise<void> {
  await db.batch([
    db.prepare("UPDATE kitchen_access SET off_at = ? WHERE person_id = ? AND off_at IS NULL").bind(now, personId),
    ...endSharing(db, personId),
  ]);
}

/** Null sets the default again. False when this person does not have Kitchen. */
export async function setRecipeLimit(db: D1Database, personId: string, limit: number | null): Promise<boolean> {
  const { meta } = await db
    .prepare("UPDATE kitchen_access SET recipe_limit = ? WHERE person_id = ? AND off_at IS NULL")
    .bind(limit, personId)
    .run();
  return meta.changes > 0;
}

/** For someone who is removed from the app. */
export async function deleteKitchenAccess(db: D1Database, personId: string): Promise<void> {
  await db.batch([db.prepare("DELETE FROM kitchen_access WHERE person_id = ?").bind(personId), ...endSharing(db, personId)]);
}

/** People with their Kitchen switch and recipe limit, for the admin. Nothing about their recipes. */
export async function withKitchen(db: D1Database, list: AdminPerson[]): Promise<AdminPerson[]> {
  const { results } = await db
    .prepare("SELECT person_id, off_at, recipe_limit FROM kitchen_access WHERE person_id IN (SELECT value FROM json_each(?))")
    .bind(JSON.stringify(list.map((person) => person.id)))
    .all<{ person_id: string; off_at: number | null; recipe_limit: number | null }>();
  const access = new Map(results.map((row) => [row.person_id, row]));
  return list.map((person) => {
    const row = access.get(person.id);
    return row ? { ...person, kitchen: row.off_at === null, recipeLimit: row.recipe_limit } : person;
  });
}
