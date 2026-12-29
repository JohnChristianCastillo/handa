// Who has Kitchen, how many recipes they may have and the look they picked. Kept in DB and not in
// PEOPLE, because it is only about Handa.

import type { AdminPerson } from "../../shared/api";
import { LIMITS, toKitchenTheme, type KitchenTheme } from "../../shared/rules";

/** SQL condition: this person id has Kitchen now. Give it a column or a parameter such as "?1". */
export function kitchenOn(personId: string): string {
  return `EXISTS (SELECT 1 FROM kitchen_access k WHERE k.person_id = ${personId} AND k.off_at IS NULL)`;
}

export async function hasKitchen(db: D1Database, personId: string): Promise<boolean> {
  return (await db.prepare(`SELECT 1 AS yes WHERE ${kitchenOn("?1")}`).bind(personId).first()) !== null;
}

/** The look someone picked for their kitchen, or null without Kitchen. */
export async function kitchenThemeOf(db: D1Database, personId: string): Promise<KitchenTheme | null> {
  const row = await db.prepare("SELECT theme FROM kitchen_access WHERE person_id = ?1 AND off_at IS NULL").bind(personId).first<{ theme: string | null }>();
  return row && toKitchenTheme(row.theme);
}

const HOUR = 60 * 60 * 1000;

/**
 * Saves the look. Picking the one they already have writes nothing and is
 * always fine. The hour starts at the first change. One statement, so two
 * changes at the same time cannot both be the last allowed one.
 */
export async function setKitchenTheme(db: D1Database, personId: string, theme: KitchenTheme, now: number, unlimited: boolean): Promise<"not_found" | "too_many_changes" | null> {
  const newHour = "(theme_hour_at IS NULL OR theme_hour_at <= ?3)";
  const { meta } = await db
    .prepare(
      `UPDATE kitchen_access
       SET theme = ?2,
           theme_changes = CASE WHEN ${newHour} THEN 1 ELSE theme_changes + 1 END,
           theme_hour_at = CASE WHEN ${newHour} THEN ?4 ELSE theme_hour_at END
       WHERE person_id = ?1 AND off_at IS NULL AND COALESCE(theme, 'everyday') <> ?2
         AND (?5 = 1 OR ${newHour} OR theme_changes < ?6)`,
    )
    .bind(personId, theme, now - HOUR, now, unlimited ? 1 : 0, LIMITS.kitchenThemesPerHour)
    .run();
  if (meta.changes > 0) return null;
  const current = await kitchenThemeOf(db, personId);
  if (current === null) return "not_found";
  return current === theme ? null : "too_many_changes";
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

/** Everyone's Kitchen switch and recipe limit, by person id, for the admin. Nothing about their recipes. */
export async function kitchenSettings(db: D1Database): Promise<Map<string, Pick<AdminPerson, "kitchen" | "recipeLimit">>> {
  const { results } = await db
    .prepare("SELECT person_id, off_at, recipe_limit FROM kitchen_access")
    .all<{ person_id: string; off_at: number | null; recipe_limit: number | null }>();
  return new Map(results.map((row) => [row.person_id, { kitchen: row.off_at === null, recipeLimit: row.recipe_limit }]));
}
