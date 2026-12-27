// What came of adding each address to Cloudflare's list, in the DB database.
// Addresses are stored only as a hash.

import { hashToken } from "../lib/crypto";

export type AddressOutcome = "trying" | "added" | "limit" | "no_access" | "refused" | "unavailable";

export interface AddressTry {
  outcome: AddressOutcome;
  code: number | null;
}

/** An address is tried at most once in this time. */
const RETRY_AFTER = 24 * 60 * 60 * 1000;

const hashAddress = (email: string) => hashToken(email.toLowerCase());

/**
 * Claims the right to add this address now. False when it was tried in the last
 * day (also by a run going on right now) or when the person has emails off.
 */
export async function claimAddress(db: D1Database, personId: string, email: string, now: number): Promise<boolean> {
  const row = await db
    .prepare(
      `INSERT INTO email_address (address_hash, tried_at, outcome)
       SELECT ?1, ?2, 'trying' WHERE NOT EXISTS (SELECT 1 FROM email_setting WHERE person_id = ?3)
       ON CONFLICT (address_hash) DO UPDATE SET tried_at = excluded.tried_at, outcome = 'trying', code = NULL
       WHERE email_address.tried_at <= ?4
       RETURNING address_hash`,
    )
    .bind(await hashAddress(email), now, personId, now - RETRY_AFTER)
    .first();
  return row !== null;
}

export async function finishAddress(db: D1Database, email: string, result: AddressTry): Promise<void> {
  await db
    .prepare("UPDATE email_address SET outcome = ?, code = ? WHERE address_hash = ?")
    .bind(result.outcome, result.code, await hashAddress(email))
    .run();
}

/** The last try of each of these addresses, by address. One query. */
export async function addressTries(db: D1Database, addresses: readonly string[]): Promise<Map<string, AddressTry>> {
  if (addresses.length === 0) return new Map();
  const byHash = new Map(await Promise.all(addresses.map(async (email) => [await hashAddress(email), email] as const)));
  const { results } = await db
    .prepare("SELECT address_hash, outcome, code FROM email_address WHERE address_hash IN (SELECT value FROM json_each(?))")
    .bind(JSON.stringify([...byHash.keys()]))
    .all<{ address_hash: string } & AddressTry>();
  return new Map(results.map((row) => [byHash.get(row.address_hash)!, { outcome: row.outcome, code: row.code }]));
}
