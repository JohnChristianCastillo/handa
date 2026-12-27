// Getting connected people's addresses onto Cloudflare's list of confirmed
// destinations. Handa adds the address, Cloudflare emails the person a link, and
// after a click party emails can reach them. Off without EMAIL_ADDRESSES_TOKEN.

import type { AdminPeopleResponse, AdminPerson, MyEmailStatus } from "../shared/api";
import { ADDRESS_LIMIT, addAddress, addressConfig, fetchAddresses, type ListResult } from "./lib/cloudflareAddresses";
import * as addresses from "./store/addresses";
import { emailsOff, unconfirmedPeople } from "./store/emails";
import * as people from "./store/people";

const MINUTE = 60 * 1000;
/** How long the list is kept for the admin pages. */
const KEEP = 5 * MINUTE;
/** Someone still waiting has probably just clicked the link, so their own page looks again sooner. */
const KEEP_WAITING = 20 * 1000;
const KEEP_PROBLEM = MINUTE;
/** New addresses per run, well under the number of requests one run may make. */
const MAX_PER_RUN = 20;

/** The last answer, kept in this Worker instance's memory only. */
let kept: { result: ListResult; at: number } | null = null;

export function forgetAddresses(): void {
  kept = null;
}

/** Cloudflare's list, at most `maxAge` old. Null when adding addresses is off. */
async function addressList(env: Env, maxAge = KEEP): Promise<ListResult | null> {
  const config = addressConfig(env);
  if (!config) return null;
  if (kept && Date.now() - kept.at < (kept.result.ok ? maxAge : Math.min(maxAge, KEEP_PROBLEM))) return kept.result;
  const result = await fetchAddresses(config);
  kept = { result, at: Date.now() };
  return result;
}

/**
 * Adds the addresses that are not on Cloudflare's list yet: of one person, or
 * (the hourly job) of everyone who is connected and has emails on. Addresses
 * already listed are left alone. A failure is remembered for the admin page and
 * tried again by the hourly job, at most once a day per address.
 */
export async function addMissingAddresses(env: Env, now: number, personId?: string): Promise<void> {
  const config = addressConfig(env);
  if (!config) return;
  const connected = await people.allGoogleEmails(env.PEOPLE);
  const chosen = [...connected].filter(([id]) => personId === undefined || id === personId);
  const off = await emailsOff(env.DB, chosen.map(([id]) => id));
  const wanted = chosen.filter(([id]) => !off.has(id));
  if (wanted.length === 0) return;

  const listed = await addressList(env, 0);
  if (!listed?.ok) return; // nothing claimed, so the next hourly run tries again
  const missing = wanted.filter(([, email]) => !listed.addresses.has(email.toLowerCase()));
  let requests = 0;
  for (const [id, email] of missing) {
    if (requests >= MAX_PER_RUN) break;
    if (!(await addresses.claimAddress(env.DB, id, email, now))) continue;
    requests++;
    const result = await addAddress(config, email);
    // Cloudflare documents no error number for a full list, so go by its length.
    const full = result.outcome === "refused" && listed.addresses.size >= ADDRESS_LIMIT;
    const outcome = full ? "limit" : result.outcome;
    await addresses.finishAddress(env.DB, email, { outcome, code: result.code });
    if (outcome !== "added") console.error("Email address not added", outcome);
  }
  if (requests > 0) forgetAddresses();
}

/** The part of a request's context this needs. */
interface RequestContext {
  env: Env;
  readonly executionCtx: { waitUntil(promise: Promise<unknown>): void };
}

/** Adds this person's address without holding up the response. A failure changes nothing for them. */
export function addAddressLater(c: RequestContext, personId: string): void {
  const work = addMissingAddresses(c.env, Date.now(), personId).catch((error: unknown) => {
    console.error("Adding an email address failed", error instanceof Error ? error.name : "unknown");
  });
  let ctx;
  try {
    ctx = c.executionCtx;
  } catch {
    return; // called without an execution context (some tests)
  }
  ctx.waitUntil(work);
}

/** Of these addresses, the ones not confirmed yet. Null when Cloudflare cannot say. */
export async function unconfirmedAddresses(env: Env, emails: Iterable<string>): Promise<Set<string> | null> {
  const listed = await addressList(env);
  if (!listed?.ok) return null;
  return new Set([...emails].filter((email) => listed.addresses.get(email.toLowerCase()) !== true));
}

/** What "Your account" and the page after connecting say about my address. */
export async function myEmailStatus(env: Env, personId: string): Promise<MyEmailStatus> {
  const nothing: MyEmailStatus = { status: null, email: null };
  if (!addressConfig(env)) return nothing;
  const [email, off] = await Promise.all([people.googleEmailOf(env.PEOPLE, personId), emailsOff(env.DB, [personId])]);
  if (!email || off.has(personId)) return nothing;
  const key = email.toLowerCase();
  let listed = await addressList(env);
  if (listed?.ok && !listed.addresses.get(key)) listed = await addressList(env, KEEP_WAITING);
  if (!listed?.ok) return nothing;
  const confirmed = listed.addresses.get(key);
  if (confirmed !== undefined) return { status: confirmed ? "confirmed" : "waiting", email };
  const outcome = (await addresses.addressTries(env.DB, [email])).get(email)?.outcome;
  if (outcome === "added") return { status: "waiting", email };
  // Refused: nothing the person can do, so only the admin sees it.
  if (outcome === "limit" || outcome === "no_access" || outcome === "refused") return nothing;
  return { status: "coming", email };
}

/** People with how their emails stand, for the admin's People page. */
export async function withEmailStatus(env: Env, list: AdminPerson[]): Promise<AdminPeopleResponse> {
  const connected = list.flatMap((person) => person.googleEmail ?? []);
  const [unconfirmed, listed] = await Promise.all([
    unconfirmedPeople(env.DB),
    connected.length > 0 ? addressList(env) : null,
  ]);
  const withNotes = list.map((person) => ({ ...person, emailsUnconfirmed: unconfirmed.has(person.id) }));
  if (!listed) return { people: withNotes, emailCheck: null };

  const [off, tries] = await Promise.all([
    emailsOff(env.DB, list.map((person) => person.id)),
    addresses.addressTries(env.DB, connected),
  ]);
  return {
    people: withNotes.map((person): AdminPerson => {
      const email = person.googleEmail;
      if (!email) return person;
      if (off.has(person.id)) return { ...person, emailStatus: "off" };
      if (!listed.ok) return person;
      const confirmed = listed.addresses.get(email.toLowerCase());
      if (confirmed) return { ...person, emailStatus: "on" };
      const last = confirmed === undefined ? tries.get(email) : undefined;
      const emailProblem =
        last && last.outcome !== "added" && last.outcome !== "trying" ? { reason: last.outcome, code: last.code } : null;
      return { ...person, emailStatus: "waiting", emailProblem };
    }),
    emailCheck: listed.ok ? "ok" : listed.reason,
  };
}
