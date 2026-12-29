// The PEOPLE database: people and their logins. It is shared with other family
// apps, so nothing here knows about parties.

import type { AdminPerson, PersonRef } from "../../shared/api";
import { hashToken, newId } from "../lib/crypto";
import { deriveLinkToken } from "../lib/links";

interface PersonRow {
  id: string;
  name: string;
  is_host: number;
  link_version: number;
  token_hash: string | null;
  created_at: number;
  google_email: string | null;
}

const PERSON_COLUMNS = `id, name, is_host, link_version, token_hash, created_at,
  (SELECT email FROM google_account g WHERE g.person_id = person.id) AS google_email`;

function toAdminPerson(row: PersonRow): AdminPerson {
  return {
    id: row.id,
    name: row.name,
    isHost: row.is_host === 1,
    hasLink: row.token_hash !== null,
    linkVersion: row.link_version,
    googleEmail: row.google_email,
    emailsUnconfirmed: false,
    // Filled in by the admin routes: this database knows nothing about it.
    kitchen: false,
    recipeLimit: null,
    createdAt: row.created_at,
  };
}

export async function listPeople(db: D1Database): Promise<AdminPerson[]> {
  const { results } = await db
    .prepare(`SELECT ${PERSON_COLUMNS} FROM person WHERE removed_at IS NULL ORDER BY name COLLATE NOCASE`)
    .all<PersonRow>();
  return results.map(toAdminPerson);
}

export async function getPerson(db: D1Database, personId: string): Promise<AdminPerson | null> {
  const row = await db
    .prepare(`SELECT ${PERSON_COLUMNS} FROM person WHERE id = ? AND removed_at IS NULL`)
    .bind(personId)
    .first<PersonRow>();
  return row ? toAdminPerson(row) : null;
}

export async function getHost(db: D1Database): Promise<AdminPerson | null> {
  const row = await db
    .prepare(`SELECT ${PERSON_COLUMNS} FROM person WHERE is_host = 1 AND removed_at IS NULL`)
    .first<PersonRow>();
  return row ? toAdminPerson(row) : null;
}

/**
 * Names for these ids, removed people included, so old parties keep showing
 * who made what. One query, whatever the number of ids.
 */
export async function namesById(db: D1Database, ids: Iterable<string>): Promise<Map<string, string>> {
  const unique = [...new Set(ids)];
  const names = new Map<string, string>();
  if (unique.length === 0) return names;
  const { results } = await db
    .prepare(`SELECT id, name FROM person WHERE id IN (SELECT value FROM json_each(?))`)
    .bind(JSON.stringify(unique))
    .all<PersonRef>();
  for (const row of results) names.set(row.id, row.name);
  return names;
}

/**
 * Everyone's name, removed people included. For a view that would otherwise have
 * to wait for its ids first: this can be asked at the same time. It is a
 * family, so the whole table is small.
 */
export async function allNames(db: D1Database): Promise<Map<string, string>> {
  const { results } = await db.prepare("SELECT id, name FROM person").all<PersonRef>();
  return new Map(results.map((row) => [row.id, row.name]));
}

/** Stand-in name for a person id that is missing from PEOPLE. */
const UNKNOWN_NAME = "?";

/** A person with their name from a namesById or allNames map. */
export function personRef(names: Map<string, string>, id: string): PersonRef {
  return { id, name: names.get(id) ?? UNKNOWN_NAME };
}

/** Ids of live people among these ids. */
export async function liveIds(db: D1Database, ids: readonly string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const { results } = await db
    .prepare(`SELECT id FROM person WHERE removed_at IS NULL AND id IN (SELECT value FROM json_each(?))`)
    .bind(JSON.stringify(ids))
    .all<{ id: string }>();
  return new Set(results.map((row) => row.id));
}

/** Names among these that a live person already has, ignoring case. */
export async function takenNames(db: D1Database, names: readonly string[], exceptPersonId = ""): Promise<string[]> {
  const { results } = await db
    .prepare(
      `SELECT name FROM person WHERE removed_at IS NULL AND id != ?
       AND lower(name) IN (SELECT lower(value) FROM json_each(?))`,
    )
    .bind(exceptPersonId, JSON.stringify(names))
    .all<{ name: string }>();
  return results.map((row) => row.name);
}

/** Adds several people at once, all or none. */
export async function addPeople(db: D1Database, names: readonly string[], now: number): Promise<string[]> {
  const ids = names.map(() => newId());
  await db.batch(
    names.map((name, i) =>
      db.prepare("INSERT INTO person (id, name, created_at) VALUES (?, ?, ?)").bind(ids[i], name, now),
    ),
  );
  return ids;
}

export async function renamePerson(db: D1Database, personId: string, name: string): Promise<void> {
  await db.prepare("UPDATE person SET name = ? WHERE id = ? AND removed_at IS NULL").bind(name, personId).run();
}

/** Marks the person who runs the app ("this is me"), and unmarks anyone else. */
export async function setHost(db: D1Database, personId: string): Promise<void> {
  await db.batch([
    db.prepare("UPDATE person SET is_host = 0 WHERE is_host = 1 AND id != ?").bind(personId),
    db.prepare("UPDATE person SET is_host = 1 WHERE id = ? AND removed_at IS NULL").bind(personId),
  ]);
}

function revokeLogins(db: D1Database, personId: string, now: number): D1PreparedStatement {
  return db
    .prepare("UPDATE login SET revoked_at = ? WHERE person_id = ? AND revoked_at IS NULL")
    .bind(now, personId);
}

/** Removes a person: their link, Google account and logins stop working; their name stays for old parties. */
export async function removePerson(db: D1Database, personId: string, now: number): Promise<void> {
  await db.batch([
    db
      .prepare("UPDATE person SET removed_at = ?, token_hash = NULL, is_host = 0 WHERE id = ? AND removed_at IS NULL")
      .bind(now, personId),
    db.prepare("DELETE FROM google_account WHERE person_id = ?").bind(personId),
    revokeLogins(db, personId, now),
  ]);
}

/**
 * The person's current link token. Stores its hash so the link works; copying
 * twice gives the same link. Returns null for someone with a Google account:
 * their link is no longer used, so it is never made valid again here.
 */
export async function currentLinkToken(db: D1Database, secret: string, person: AdminPerson): Promise<string | null> {
  const token = await deriveLinkToken(secret, person.id, person.linkVersion);
  const result = await db
    .prepare(
      `UPDATE person SET token_hash = ? WHERE id = ? AND link_version = ? AND removed_at IS NULL
       AND NOT EXISTS (SELECT 1 FROM google_account WHERE person_id = person.id)`,
    )
    .bind(await hashToken(token), person.id, person.linkVersion)
    .run();
  return result.meta.changes === 1 ? token : null;
}

/**
 * Raises the link version: the old link and every login made with it stop
 * working, and a connected Google account is disconnected. This is the way
 * back for a lost Google account or the wrong person connecting.
 */
export async function newLinkToken(db: D1Database, secret: string, person: AdminPerson, now: number): Promise<string> {
  const version = person.linkVersion + 1;
  const token = await deriveLinkToken(secret, person.id, version);
  await db.batch([
    db
      .prepare(
        "UPDATE person SET link_version = ?, token_hash = ? WHERE id = ? AND link_version = ? AND removed_at IS NULL",
      )
      .bind(version, await hashToken(token), person.id, person.linkVersion),
    // Only when the update above happened, so a racing connect is never half undone.
    db
      .prepare(
        `DELETE FROM google_account WHERE person_id = ?1
         AND EXISTS (SELECT 1 FROM person WHERE id = ?1 AND link_version = ?2 AND removed_at IS NULL)`,
      )
      .bind(person.id, version),
    revokeLogins(db, person.id, now),
  ]);
  return token;
}

/** The live person whose current link has this token hash. */
export async function personByTokenHash(db: D1Database, tokenHash: string): Promise<string | null> {
  const row = await db
    .prepare("SELECT id FROM person WHERE token_hash = ? AND removed_at IS NULL")
    .bind(tokenHash)
    .first<{ id: string }>();
  return row?.id ?? null;
}

// ---------- Google accounts ----------

/** The connected email address of a live person, or null. */
export async function googleEmailOf(db: D1Database, personId: string): Promise<string | null> {
  const row = await db
    .prepare(
      `SELECT g.email FROM google_account g JOIN person p ON p.id = g.person_id
       WHERE g.person_id = ? AND p.removed_at IS NULL`,
    )
    .bind(personId)
    .first<{ email: string }>();
  return row?.email ?? null;
}

/** Connected email addresses of these people, live people only. One query. */
export async function googleEmailsOf(db: D1Database, personIds: readonly string[]): Promise<Map<string, string>> {
  if (personIds.length === 0) return new Map();
  const { results } = await db
    .prepare(
      `SELECT g.person_id, g.email FROM google_account g JOIN person p ON p.id = g.person_id
       WHERE g.person_id IN (SELECT value FROM json_each(?)) AND p.removed_at IS NULL`,
    )
    .bind(JSON.stringify(personIds))
    .all<{ person_id: string; email: string }>();
  return new Map(results.map((row) => [row.person_id, row.email]));
}

/** Every connected email address of a live person, by person id. */
export async function allGoogleEmails(db: D1Database): Promise<Map<string, string>> {
  const { results } = await db
    .prepare(
      `SELECT g.person_id, g.email FROM google_account g JOIN person p ON p.id = g.person_id
       WHERE p.removed_at IS NULL ORDER BY g.connected_at`,
    )
    .all<{ person_id: string; email: string }>();
  return new Map(results.map((row) => [row.person_id, row.email]));
}

/**
 * True when this token was the last personal link of someone who has since
 * connected Google. Connecting raises the link version by one, so that link
 * was made from the version before it. Used only to say so on the page.
 */
export async function isReplacedLink(db: D1Database, secret: string, tokenHash: string): Promise<boolean> {
  const { results } = await db
    .prepare(
      `SELECT p.id, p.link_version FROM person p JOIN google_account g ON g.person_id = p.id
       WHERE p.removed_at IS NULL AND p.link_version > 1`,
    )
    .all<{ id: string; link_version: number }>();
  for (const row of results) {
    if ((await hashToken(await deriveLinkToken(secret, row.id, row.link_version - 1))) === tokenHash) return true;
  }
  return false;
}

/** The live person this Google account is connected to. */
export async function personByGoogleSub(db: D1Database, sub: string): Promise<string | null> {
  const row = await db
    .prepare(
      `SELECT p.id FROM google_account g JOIN person p ON p.id = g.person_id
       WHERE g.sub = ? AND p.removed_at IS NULL`,
    )
    .bind(sub)
    .first<{ id: string }>();
  return row?.id ?? null;
}

/** Keeps the stored address in step with Google's, for mail and the admin page. True when it changed. */
export async function updateGoogleEmail(db: D1Database, personId: string, email: string): Promise<boolean> {
  const { meta } = await db
    .prepare("UPDATE google_account SET email = ? WHERE person_id = ? AND email != ?")
    .bind(email, personId, email)
    .run();
  return meta.changes > 0;
}

export type ConnectResult = "connected" | "taken" | "already";

async function connectRefusal(db: D1Database, personId: string, sub: string): Promise<ConnectResult | null> {
  const row = await db
    .prepare(
      `SELECT
         EXISTS (SELECT 1 FROM google_account WHERE person_id = ?1) AS has_account,
         EXISTS (SELECT 1 FROM google_account WHERE sub = ?2 AND person_id != ?1) AS taken`,
    )
    .bind(personId, sub)
    .first<{ has_account: number; taken: number }>();
  if (row?.taken) return "taken";
  if (row?.has_account) return "already";
  return null;
}

/**
 * Connects a Google account to a person, all in one batch: the account is
 * stored, the personal link dies (no hash, version raised) and every other
 * login of the person ends; the login doing the connecting stays. A Google
 * account that belongs to someone else, or a person who already has one, is
 * refused and nothing changes.
 */
export async function connectGoogle(
  db: D1Database,
  personId: string,
  identity: { sub: string; email: string },
  keepLoginHash: string,
  now: number,
): Promise<ConnectResult> {
  const refusal = await connectRefusal(db, personId, identity.sub);
  if (refusal) return refusal;
  // The updates run only when this batch stored this account for this person.
  const connected = "EXISTS (SELECT 1 FROM google_account WHERE person_id = ?1 AND sub = ?2)";
  try {
    await db.batch([
      db
        .prepare(
          `INSERT INTO google_account (person_id, sub, email, connected_at)
           SELECT ?1, ?2, ?3, ?4 WHERE EXISTS (SELECT 1 FROM person WHERE id = ?1 AND removed_at IS NULL)`,
        )
        .bind(personId, identity.sub, identity.email, now),
      db
        .prepare(`UPDATE person SET token_hash = NULL, link_version = link_version + 1 WHERE id = ?1 AND ${connected}`)
        .bind(personId, identity.sub),
      db
        .prepare(
          `UPDATE login SET revoked_at = ?3 WHERE person_id = ?1 AND revoked_at IS NULL AND id_hash != ?4
           AND ${connected}`,
        )
        .bind(personId, identity.sub, now, keepLoginHash),
    ]);
  } catch {
    // A unique key lost a race with another connect; the batch changed nothing.
    return (await connectRefusal(db, personId, identity.sub)) ?? "taken";
  }
  return (await personByGoogleSub(db, identity.sub)) === personId ? "connected" : "taken";
}
