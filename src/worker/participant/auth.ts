// Participant login. Opening a personal link (/j/<token>) or the admin's "Open
// as me" creates a login: the browser keeps a random id in an HttpOnly cookie
// and the PEOPLE database stores only its SHA-256.

import type { Context, MiddlewareHandler } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import type { PersonRef } from "../../shared/api";
import { isUpcoming, PERSON_COOKIE, UPCOMING_AFTER_START_MS } from "../../shared/rules";
import { hashToken, newToken } from "../lib/crypto";
import { apiError } from "../lib/http";
import { isTokenShaped, linkSecret } from "../lib/links";
import { isRateLimited } from "../lib/rateLimit";
import { googleConfig } from "../lib/google";
import { hasKitchen } from "../store/kitchen";
import { isReplacedLink, personByTokenHash } from "../store/people";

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

/**
 * Says who logged in here last, readable for the app: without signal it is the
 * only way to know that a list kept on this device is someone else's. It gives
 * no access to anything.
 */
function setPersonCookie<E extends WorkerEnv>(c: Context<E>, personId: string): void {
  setCookie(c, PERSON_COOKIE, personId, { secure: secureCookies(c), sameSite: "Lax", path: "/", maxAge: COOKIE_MAX_AGE_S });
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
  setPersonCookie(c, personId);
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
export async function resolvePerson<E extends WorkerEnv>(
  c: Context<E>,
  now: number,
  { renew = true }: { renew?: boolean } = {},
): Promise<PersonRef | null> {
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
  if (renew && now - row.last_seen_at >= RENEW_INTERVAL_MS) {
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

/** After participantAuth: without Kitchen access these routes do not exist. */
export const kitchenAuth: MiddlewareHandler<{ Bindings: Env; Variables: ParticipantVariables }> = async (c, next) => {
  if (!(await hasKitchen(c.env.DB, c.get("me").id))) return apiError(c, 404, "not_found");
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

/** Ends this browser's login: the stored login is revoked and the cookie removed. */
export async function logout<E extends WorkerEnv>(c: Context<E>, now: number): Promise<void> {
  const loginId = getCookie(c, cookieName(c));
  if (isTokenShaped(loginId)) {
    await c.env.PEOPLE.prepare("UPDATE login SET revoked_at = ? WHERE id_hash = ? AND revoked_at IS NULL")
      .bind(now, await hashToken(loginId))
      .run();
  }
  deleteCookie(c, cookieName(c), { httpOnly: true, secure: secureCookies(c), sameSite: "Lax", path: "/" });
  deleteCookie(c, PERSON_COOKIE, { secure: secureCookies(c), sameSite: "Lax", path: "/" });
}

/** Where a first visit from a personal link goes: the welcome page offering Google, then the landing page. */
export function welcomePath(next: string): string {
  return `/welcome?${new URLSearchParams({ next }).toString()}`;
}

/**
 * Handles a personal link: log in and go on, or to the "link not valid" page.
 * The first time a person opens it on a device, and Google is on, the welcome
 * page offers connecting Google first. The link of someone who connected
 * Google leads to a page that says so.
 */
export async function joinWithToken<E extends WorkerEnv>(c: Context<E>, token: string | undefined): Promise<Response> {
  c.header("Cache-Control", "no-store");
  // Checked before the token, so guessing links gets slow either way.
  if (await isRateLimited(c, "JOIN_LIMIT")) return c.redirect("/too-many-tries", 302);
  const secret = linkSecret(c.env);
  if (!secret) {
    console.error("LINK_SECRET is missing; personal links are refused");
    return c.redirect("/link-invalid", 302);
  }
  if (!isTokenShaped(token)) return c.redirect("/link-invalid", 302);
  const tokenHash = await hashToken(token);
  const personId = await personByTokenHash(c.env.PEOPLE, tokenHash);
  if (!personId) {
    const replaced = await isReplacedLink(c.env.PEOPLE, secret, tokenHash);
    return c.redirect(replaced ? "/link-replaced" : "/link-invalid", 302);
  }
  const now = Date.now();
  const before = await resolvePerson(c, now, { renew: false });
  await startLogin(c, personId, now);
  const landing = await landingPath(c.env.DB, personId, now);
  const firstTime = before?.id !== personId;
  return c.redirect(firstTime && googleConfig(c.env) ? welcomePath(landing) : landing, 302);
}
