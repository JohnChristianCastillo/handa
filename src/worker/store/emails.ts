// Email settings and what was sent, in the DB database. Addresses are not kept
// here: they come from the connected Google account in PEOPLE.

export type EmailKind = "invite" | "reminder";
export type EmailStatus = "sending" | "sent" | "not_confirmed" | "failed" | "unknown";
export type FinalStatus = Exclude<EmailStatus, "sending">;

const DAY = 24 * 60 * 60 * 1000;

/** A "sending" row this old belongs to a run that stopped halfway: the email may or may not have gone out. */
export const STALE_SENDING = 10 * 60 * 1000;

/** The people among these ids who switched emails off. */
export async function emailsOff(db: D1Database, personIds: readonly string[]): Promise<Set<string>> {
  if (personIds.length === 0) return new Set();
  const { results } = await db
    .prepare(`SELECT person_id FROM email_setting WHERE person_id IN (SELECT value FROM json_each(?))`)
    .bind(JSON.stringify(personIds))
    .all<{ person_id: string }>();
  return new Set(results.map((row) => row.person_id));
}

export async function setEmailsOn(db: D1Database, personId: string, on: boolean, now: number): Promise<void> {
  if (on) {
    await db.prepare("DELETE FROM email_setting WHERE person_id = ?").bind(personId).run();
  } else {
    await db.prepare("INSERT INTO email_setting (person_id, off_at) VALUES (?, ?) ON CONFLICT (person_id) DO NOTHING").bind(personId, now).run();
  }
}

export interface SentRow {
  status: EmailStatus;
  sentAt: number;
}

/** Every email row of a party, by kind and person. One query. */
export async function partyEmails(db: D1Database, partyId: string): Promise<Record<EmailKind, Map<string, SentRow>>> {
  const { results } = await db
    .prepare("SELECT person_id, kind, status, sent_at FROM email_sent WHERE party_id = ?")
    .bind(partyId)
    .all<{ person_id: string; kind: EmailKind; status: EmailStatus; sent_at: number }>();
  const rows: Record<EmailKind, Map<string, SentRow>> = { invite: new Map(), reminder: new Map() };
  for (const row of results) rows[row.kind].set(row.person_id, { status: row.status, sentAt: row.sent_at });
  return rows;
}

/**
 * Whether an email may be tried (again) without anyone deciding to: never
 * tried, or the last try was refused before sending. Must match claimEmails.
 */
export function mayTry(row: SentRow | undefined): boolean {
  return row === undefined || row.status === "not_confirmed" || row.status === "failed";
}

/** An email that may or may not have arrived: only the admin decides to send it again. */
export function mayNotHaveArrived(row: SentRow | undefined, now: number): boolean {
  return row?.status === "unknown" || (row?.status === "sending" && row.sentAt < now - STALE_SENDING);
}

/**
 * Claims the right to send one email to each of these people, in one
 * statement, and returns whom it got. Each email is claimed by exactly one
 * caller, also when several run at once: the row is written before sending,
 * and an existing row is taken over only when its last try was refused before
 * sending. With `again` (the admin pressed "Send again") also when it may not
 * have arrived.
 */
export async function claimEmails(
  db: D1Database,
  partyId: string,
  personIds: readonly string[],
  kind: EmailKind,
  now: number,
  again = false,
): Promise<Set<string>> {
  if (personIds.length === 0) return new Set();
  const { results } = await db
    .prepare(
      `INSERT INTO email_sent (party_id, person_id, kind, sent_at, status)
       SELECT ?1, value, ?2, ?3, 'sending' FROM json_each(?4) WHERE true
       ON CONFLICT (party_id, person_id, kind) DO UPDATE SET status = 'sending', sent_at = excluded.sent_at
       WHERE email_sent.status IN ('not_confirmed', 'failed')
          OR (?5 = 1 AND (email_sent.status = 'unknown' OR (email_sent.status = 'sending' AND email_sent.sent_at < ?6)))
       RETURNING person_id`,
    )
    .bind(partyId, kind, now, JSON.stringify([...new Set(personIds)]), again ? 1 : 0, now - STALE_SENDING)
    .all<{ person_id: string }>();
  return new Set(results.map((row) => row.person_id));
}

/** Records how each claimed email went. One batch, which counts as one query. */
export async function finishEmails(db: D1Database, partyId: string, kind: EmailKind, outcomes: ReadonlyMap<string, FinalStatus>): Promise<void> {
  const byStatus = new Map<FinalStatus, string[]>();
  for (const [personId, status] of outcomes) byStatus.set(status, [...(byStatus.get(status) ?? []), personId]);
  if (byStatus.size === 0) return;
  await db.batch(
    [...byStatus].map(([status, ids]) =>
      db
        .prepare("UPDATE email_sent SET status = ? WHERE party_id = ? AND kind = ? AND person_id IN (SELECT value FROM json_each(?))")
        .bind(status, partyId, kind, JSON.stringify(ids)),
    ),
  );
}

/** People whose latest email could not be sent because Cloudflare has not confirmed their address. */
export async function unconfirmedPeople(db: D1Database): Promise<Set<string>> {
  const { results } = await db
    .prepare(
      `SELECT person_id FROM email_sent e
       WHERE status = 'not_confirmed'
         AND NOT EXISTS (SELECT 1 FROM email_sent later WHERE later.person_id = e.person_id
                         AND later.status = 'sent' AND later.sent_at >= e.sent_at)
       GROUP BY person_id`,
    )
    .all<{ person_id: string }>();
  return new Set(results.map((row) => row.person_id));
}

/** Parties whose lock is in the next 24 hours and has not passed. */
export async function partiesLockingSoon(db: D1Database, now: number): Promise<string[]> {
  const { results } = await db
    .prepare("SELECT id FROM party WHERE lock_at > ? AND lock_at <= ? ORDER BY lock_at")
    .bind(now, now + DAY)
    .all<{ id: string }>();
  return results.map((row) => row.id);
}
