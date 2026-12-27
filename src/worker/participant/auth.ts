// Participant login. Opening a personal link (/j/<token>) or the admin's "Open
// as me" creates a login: the browser keeps a random id in an HttpOnly cookie
// and the PEOPLE database stores only its SHA-256.

import type { Context, MiddlewareHandler } from "hono";
import { getCookie, setCookie } from "hono/cookie";
import type { PersonRef } from "../../shared/api";
import { isUpcoming, UPCOMING_AFTER_START_MS } from "../../shared/rules";
import { hashToken, newToken } from "../lib/crypto";
import { apiError } from "../lib/http";
import { isTokenShaped, linkSecret } from "../lib/links";
import { isRateLimited } from "../lib/rateLimit";
import { personByTokenHash } from "../store/people";

/** 400 days, the longest lifetime browsers accept. */
const COOKIE_MAX_AGE_S = 400 * 24 * 60 * 60;
/** The cookie and last_seen_at are renewed at most this often. */
const RENEW_INTERVAL_MS = 24 * 60 * 60 * 1000;

type WorkerEnv = { Bindings: Env };

export interface ParticipantVariables {
  me: PersonRef;
}

/** Secure cookies everywhere, except plain http in local development (phone on the LAN). */
export function secureCookies<E extends WorkerEnv>(c: Context<E>): boolean {
  return c.env.ENVIRONMENT !== "development" || new URL(c.req.url).protocol === "https:";
}

/** `__Host-handa`, or plain `handa` where the cookie cannot be Secure. */
export function cookieName<E extends WorkerEnv>(c: Context<E>): string {
  return secureCookies(c) ? "__Host-handa" : "handa";
}

/** Sets the login cookie. Never with a Domain attribute. */
function setLoginCookie<E extends WorkerEnv>(c: Context<E>, loginId: string): void {
  setCookie(c, cookieName(c), loginId, {
    httpOnly: true,
    secure: secureCookies(c),
    sameSite: "Lax",
    path: "/",
    maxAge: COOKIE_MAX_AGE_S,
  });
}

/** Creates a login for this person and sets its cookie on the response. */
export async function startLogin<E extends WorkerEnv>(c: Context<E>, personId: string, now: number): Promise<void> {
  const loginId = newToken();
  await c.env.PEOPLE.prepare(
    "INSERT INTO login (id_hash, person_id, app, created_at, last_seen_at) VALUES (?, ?, 'handa', ?, ?)",
  )
    .bind(await hashToken(loginId), personId, now, now)
    .run();
  setLoginCookie(c, loginId);
}

interface LoginRow {
  id_hash: string;
  last_seen_at: number;
  person_id: string;
  name: string;
}

/**
 * The person this browser is logged in as, or null. Revoked logins (new link,
 * person removed) no longer count. Active people get their cookie renewed
 * once a day, so they stay logged in.
 */
export async function resolvePerson<E extends WorkerEnv>(c: Context<E>, now: number): Promise<PersonRef | null> {
  const loginId = getCookie(c, cookieName(c));
  if (!isTokenShaped(loginId)) return null;
  const row = await c.env.PEOPLE.prepare(
    `SELECT l.id_hash, l.last_seen_at, p.id AS person_id, p.name
     FROM login l JOIN person p ON p.id = l.person_id
     WHERE l.id_hash = ? AND l.app = 'handa' AND l.revoked_at IS NULL AND p.removed_at IS NULL`,
  )
    .bind(await hashToken(loginId))
    .first<LoginRow>();
  if (!row) return null;
  if (now - row.last_seen_at >= RENEW_INTERVAL_MS) {
    await c.env.PEOPLE.prepare("UPDATE login SET last_seen_at = ? WHERE id_hash = ?").bind(now, row.id_hash).run();
    setLoginCookie(c, loginId);
  }
  return { id: row.person_id, name: row.name };
}

/** Guard for the participant API: 401 not_logged_in without a valid login. */
export const participantAuth: MiddlewareHandler<{ Bindings: Env; Variables: ParticipantVariables }> = async (
  c,
  next,
) => {
  const me = await resolvePerson(c, Date.now());
  if (!me) return apiError(c, 401, "not_logged_in");
  c.set("me", me);
  return next();
};

/** Where a person lands after logging in: their party when exactly one is upcoming, otherwise home. */
export async function landingPath(db: D1Database, personId: string, now: number): Promise<string> {
  const { results } = await db
    .prepare(
      `SELECT p.id, p.starts_at AS startsAt, p.lock_at AS lockAt
       FROM party p JOIN party_guest g ON g.party_id = p.id
       WHERE g.person_id = ? AND g.removed_at IS NULL AND p.starts_at > ?`,
    )
    .bind(personId, now - UPCOMING_AFTER_START_MS)
    .all<{ id: string; startsAt: number; lockAt: number }>();
  const upcoming = results.filter((party) => isUpcoming(party, now));
  return upcoming.length === 1 ? `/p/${upcoming[0]!.id}` : "/";
}

/** Handles a personal link: log in and go on, or to the "link not valid" page. */
export async function joinWithToken<E extends WorkerEnv>(c: Context<E>, token: string | undefined): Promise<Response> {
  c.header("Cache-Control", "no-store");
  // Checked before the token, so guessing links gets slow either way.
  if (await isRateLimited(c, "JOIN_LIMIT")) return c.redirect("/too-many-tries", 302);
  if (!linkSecret(c.env)) {
    console.error("LINK_SECRET is missing; personal links are refused");
    return c.redirect("/link-invalid", 302);
  }
  if (!isTokenShaped(token)) return c.redirect("/link-invalid", 302);
  const personId = await personByTokenHash(c.env.PEOPLE, await hashToken(token));
  if (!personId) return c.redirect("/link-invalid", 302);
  const now = Date.now();
  await startLogin(c, personId, now);
  return c.redirect(await landingPath(c.env.DB, personId, now), 302);
}
