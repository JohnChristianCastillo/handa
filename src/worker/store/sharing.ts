// Who uses which kitchen: members, invitations, joining and leaving. Everyone
// uses exactly one kitchen: their own, or the one they joined. The rules are
// part of the writes, so requests at the same moment cannot get around them.

import { LIMITS } from "../../shared/rules";
import { kitchenOn } from "./kitchen";

/** SQL: the id of the kitchen this person uses, or NULL when they never opened one. */
export function usedKitchen(personId: string): string {
  return `COALESCE((SELECT kitchen_id FROM kitchen_member WHERE person_id = ${personId}), (SELECT id FROM kitchen WHERE owner_id = ${personId}))`;
}

/** SQL, 1 or 0: these two people use the same kitchen. */
export function sameKitchen(personId: string, otherId: string): string {
  return `COALESCE(${usedKitchen(personId)} = ${usedKitchen(otherId)}, 0)`;
}

/** SQL condition: this person can read recipe `r`. The same rule as canReadRecipe, for someone with Kitchen. */
export function readableBy(personId: string): string {
  return `r.deleted_at IS NULL AND ${kitchenOn("r.person_id")} AND (r.person_id = ${personId} OR r.shared_at IS NOT NULL
    OR (r.kitchen_shared_at IS NOT NULL AND ${sameKitchen("r.person_id", personId)}))`;
}

/**
 * SQL: the ids of a kitchen's owner and members. An owner who joined another
 * kitchen still counts: their own one is put away, and nobody else is in it.
 */
export function peopleOf(kitchenId: string): string {
  return `SELECT owner_id AS id FROM kitchen WHERE id = ${kitchenId}
    UNION ALL SELECT person_id FROM kitchen_member WHERE kitchen_id = ${kitchenId}`;
}

/** SQL condition: this person joined someone else's kitchen. */
function joined(personId: string): string {
  return `EXISTS (SELECT 1 FROM kitchen_member WHERE person_id = ${personId})`;
}

/** SQL condition: someone joined this person's own kitchen. */
function sharesOwn(personId: string): string {
  return `EXISTS (SELECT 1 FROM kitchen_member o JOIN kitchen ok ON ok.id = o.kitchen_id WHERE ok.owner_id = ${personId})`;
}

/**
 * Who the owner invited, and who they can still invite: people with Kitchen,
 * without saying whose they use. Nobody for someone who does not own the
 * kitchen they use.
 */
export async function invitable(db: D1Database, personId: string, kitchenId: string): Promise<{ waiting: string[]; others: string[] }> {
  const owner = "EXISTS (SELECT 1 FROM kitchen WHERE id = ?1 AND owner_id = ?2)";
  const [waiting, others] = await db.batch([
    db
      .prepare(`SELECT person_id FROM kitchen_invite WHERE kitchen_id = ?1 AND ${owner} ORDER BY created_at, person_id`)
      .bind(kitchenId, personId),
    db
      .prepare(
        `SELECT person_id FROM kitchen_access WHERE off_at IS NULL AND ${owner} AND person_id <> ?2
         AND person_id NOT IN (SELECT person_id FROM kitchen_invite WHERE kitchen_id = ?1)
         AND person_id NOT IN (SELECT person_id FROM kitchen_member WHERE kitchen_id = ?1)`,
      )
      .bind(kitchenId, personId),
  ]);
  const ids = (result: D1Result | undefined) => (result!.results as { person_id: string }[]).map((row) => row.person_id);
  return { waiting: ids(waiting), others: ids(others) };
}

/**
 * Invites someone with Kitchen into my own kitchen. Invitations count towards
 * the most people a kitchen can have. Null when they are invited now, also
 * when they already were.
 */
export async function invite(
  db: D1Database,
  ownerId: string,
  personId: string,
  now: number,
): Promise<"not_found" | "not_owner" | "kitchen_full" | null> {
  const { meta } = await db
    .prepare(
      `INSERT INTO kitchen_invite (kitchen_id, person_id, created_at)
       SELECT k.id, ?2, ?3 FROM kitchen k
       WHERE k.owner_id = ?1 AND ?1 <> ?2 AND ${kitchenOn("?1")} AND ${kitchenOn("?2")} AND NOT ${joined("?1")}
         AND NOT EXISTS (SELECT 1 FROM kitchen_member WHERE person_id = ?2 AND kitchen_id = k.id)
         AND 1 + (SELECT COUNT(*) FROM kitchen_member WHERE kitchen_id = k.id)
           + (SELECT COUNT(*) FROM kitchen_invite WHERE kitchen_id = k.id) < ${LIMITS.peoplePerKitchen}
       ON CONFLICT DO NOTHING`,
    )
    .bind(ownerId, personId, now)
    .run();
  if (meta.changes > 0) return null;
  const why = await db
    .prepare(
      `SELECT ${joined("?1")} AS away, ${kitchenOn("?2")} AND ?1 <> ?2 AS possible,
         EXISTS (SELECT 1 FROM kitchen k WHERE k.owner_id = ?1 AND (
           EXISTS (SELECT 1 FROM kitchen_invite WHERE kitchen_id = k.id AND person_id = ?2)
           OR EXISTS (SELECT 1 FROM kitchen_member WHERE kitchen_id = k.id AND person_id = ?2))) AS already`,
    )
    .bind(ownerId, personId)
    .first<{ away: number; possible: number; already: number }>();
  if (why?.away) return "not_owner";
  if (!why?.possible) return "not_found";
  return why.already ? null : "kitchen_full";
}

/** Ends an invitation: taken back by the owner, or "No thanks". */
export async function deleteInvite(db: D1Database, ownerId: string, personId: string): Promise<void> {
  await db
    .prepare("DELETE FROM kitchen_invite WHERE person_id = ?2 AND kitchen_id IN (SELECT id FROM kitchen WHERE owner_id = ?1)")
    .bind(ownerId, personId)
    .run();
}

/**
 * Joins the kitchen of someone who invited me. My own invitations end with it,
 * because my own kitchen is put away. Null when I am in it, also when I
 * already was.
 */
export async function join(
  db: D1Database,
  personId: string,
  ownerId: string,
  now: number,
): Promise<"not_found" | "still_sharing" | "already_joined" | "kitchen_full" | null> {
  const inThisOne = `EXISTS (SELECT 1 FROM kitchen_member m JOIN kitchen k ON k.id = m.kitchen_id WHERE m.person_id = ?1 AND k.owner_id = ?2)`;
  const [inserted] = await db.batch([
    db
      .prepare(
        `INSERT INTO kitchen_member (person_id, kitchen_id, joined_at)
         SELECT ?1, k.id, ?3 FROM kitchen k JOIN kitchen_invite i ON i.kitchen_id = k.id AND i.person_id = ?1
         WHERE k.owner_id = ?2 AND ${kitchenOn("?1")} AND ${kitchenOn("?2")} AND NOT ${joined("?2")} AND NOT ${sharesOwn("?1")}
           AND 1 + (SELECT COUNT(*) FROM kitchen_member WHERE kitchen_id = k.id) < ${LIMITS.peoplePerKitchen}
         ON CONFLICT DO NOTHING`,
      )
      .bind(personId, ownerId, now),
    db
      .prepare(
        `DELETE FROM kitchen_invite WHERE ${inThisOne}
         AND ((person_id = ?1 AND kitchen_id IN (SELECT id FROM kitchen WHERE owner_id = ?2))
           OR kitchen_id IN (SELECT id FROM kitchen WHERE owner_id = ?1))`,
      )
      .bind(personId, ownerId),
  ]);
  if (inserted!.meta.changes > 0) return null;
  const why = await db
    .prepare(
      `SELECT ${inThisOne} AS here, ${joined("?1")} AS joined, ${sharesOwn("?1")} AS sharing,
         EXISTS (SELECT 1 FROM kitchen_invite i JOIN kitchen k ON k.id = i.kitchen_id
           WHERE i.person_id = ?1 AND k.owner_id = ?2 AND NOT ${joined("?2")}) AS invited`,
    )
    .bind(personId, ownerId)
    .first<{ here: number; joined: number; sharing: number; invited: number }>();
  if (why?.here) return null;
  if (!why?.invited) return "not_found";
  if (why.joined) return "already_joined";
  return why.sharing ? "still_sharing" : "kitchen_full";
}

/** Takes someone out of a kitchen: its owner removes them, or they leave. False when `byId` may not, or they were not in it. */
export async function endMembership(db: D1Database, byId: string, personId: string): Promise<boolean> {
  const { meta } = await db
    .prepare("DELETE FROM kitchen_member WHERE person_id = ?2 AND (?1 = ?2 OR kitchen_id IN (SELECT id FROM kitchen WHERE owner_id = ?1))")
    .bind(byId, personId)
    .run();
  return meta.changes > 0;
}
