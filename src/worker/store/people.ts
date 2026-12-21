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
}

const PERSON_COLUMNS = "id, name, is_host, link_version, token_hash, created_at";

function toAdminPerson(row: PersonRow): AdminPerson {
  return {
    id: row.id,
    name: row.name,
    isHost: row.is_host === 1,
    hasLink: row.token_hash !== null,
    linkVersion: row.link_version,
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

/** Stand-in name for a person id that is missing from PEOPLE. */
const UNKNOWN_NAME = "?";

/** A person with their name from a namesById map. */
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

/** Removes a person: their link and logins stop working; their name stays for old parties. */
export async function removePerson(db: D1Database, personId: string, now: number): Promise<void> {
  await db.batch([
    db
      .prepare("UPDATE person SET removed_at = ?, token_hash = NULL, is_host = 0 WHERE id = ? AND removed_at IS NULL")
      .bind(now, personId),
    revokeLogins(db, personId, now),
  ]);
}

/**
 * The person's current link token. Stores its hash so the link works; copying
 * twice gives the same link.
 */
export async function currentLinkToken(db: D1Database, secret: string, person: AdminPerson): Promise<string> {
  const token = await deriveLinkToken(secret, person.id, person.linkVersion);
  await db
    .prepare("UPDATE person SET token_hash = ? WHERE id = ? AND link_version = ? AND removed_at IS NULL")
    .bind(await hashToken(token), person.id, person.linkVersion)
    .run();
  return token;
}

/** Raises the link version: the old link and every login made with it stop working. */
export async function newLinkToken(db: D1Database, secret: string, person: AdminPerson, now: number): Promise<string> {
  const version = person.linkVersion + 1;
  const token = await deriveLinkToken(secret, person.id, version);
  await db.batch([
    db
      .prepare(
        "UPDATE person SET link_version = ?, token_hash = ? WHERE id = ? AND link_version = ? AND removed_at IS NULL",
      )
      .bind(version, await hashToken(token), person.id, person.linkVersion),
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
