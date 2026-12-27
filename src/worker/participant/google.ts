// Google login. `/auth/google/start?for=connect` links a Google account to the
// person logged in on this browser (only possible after opening a personal
// link); `for=login` logs in a person whose account is connected. An unknown
// Google account creates nothing and stores nothing.

import { Hono, type Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { addAddressLater } from "../addresses";
import { addressConfig } from "../lib/cloudflareAddresses";
import { hashToken, newToken } from "../lib/crypto";
import { authorizeUrl, exchangeCode, googleConfig, type GoogleProvider } from "../lib/google";
import { isTokenShaped } from "../lib/links";
import { isRateLimited } from "../lib/rateLimit";
import { emailsOff } from "../store/emails";
import { connectGoogle, personByGoogleSub, updateGoogleEmail } from "../store/people";
import { cookieName, landingPath, resolvePerson, secureCookies, startLogin } from "./auth";

type GoogleContext = Context<{ Bindings: Env }>;
type Purpose = "login" | "connect";

/** The attempt is kept for 10 minutes, then the person has to start again. */
const ATTEMPT_TTL_S = 10 * 60;

/** Why an attempt ended on the problem page. Shown there with a way to try again. */
export type GoogleProblem =
  | "cancelled"
  | "expired"
  | "unavailable"
  | "refused"
  | "signed-out"
  | "taken"
  | "already";

/** What one attempt needs back in the callback. Lives only in an HttpOnly cookie. */
interface Attempt {
  state: string;
  nonce: string;
  verifier: string;
  purpose: Purpose;
  /** For connect: the person who started it, so a login switched meanwhile is refused. */
  personId: string | null;
  expiresAt: number;
}

function attemptCookieName(c: GoogleContext): string {
  return secureCookies(c) ? "__Host-handa-google" : "handa-google";
}

function attemptCookieOptions(c: GoogleContext) {
  return { httpOnly: true, secure: secureCookies(c), sameSite: "Lax" as const, path: "/" };
}

function encodeAttempt(attempt: Attempt): string {
  return btoa(JSON.stringify(attempt)).replace(/=+$/, "");
}

function decodeAttempt(value: string | undefined): Attempt | null {
  if (!value) return null;
  try {
    const parsed = JSON.parse(atob(value)) as Partial<Attempt>;
    if (
      !isTokenShaped(parsed.state) ||
      !isTokenShaped(parsed.nonce) ||
      !isTokenShaped(parsed.verifier) ||
      (parsed.purpose !== "login" && parsed.purpose !== "connect") ||
      typeof parsed.expiresAt !== "number"
    ) {
      return null;
    }
    return {
      state: parsed.state,
      nonce: parsed.nonce,
      verifier: parsed.verifier,
      purpose: parsed.purpose,
      personId: typeof parsed.personId === "string" ? parsed.personId : null,
      expiresAt: parsed.expiresAt,
    };
  } catch {
    return null;
  }
}

function redirectUri(c: GoogleContext): string {
  return `${new URL(c.req.url).origin}/auth/google/callback`;
}

function problem(c: GoogleContext, reason: GoogleProblem, purpose: Purpose): Response {
  return c.redirect(`/google-problem?${new URLSearchParams({ reason, for: purpose }).toString()}`, 302);
}

function parsePurpose(value: string | undefined): Purpose | null {
  return value === "login" || value === "connect" ? value : null;
}

export function googleRoutes(google: GoogleProvider) {
  const routes = new Hono<{ Bindings: Env }>();

  routes.use("*", async (c, next) => {
    await next();
    c.res.headers.set("Cache-Control", "no-store");
  });

  routes.get("/start", async (c) => {
    const config = googleConfig(c.env);
    if (!config) return c.notFound();
    if (await isRateLimited(c, "JOIN_LIMIT")) return c.redirect("/too-many-tries", 302);
    const purpose = parsePurpose(c.req.query("for"));
    if (!purpose) return c.notFound();

    let personId: string | null = null;
    if (purpose === "connect") {
      const me = await resolvePerson(c, Date.now());
      if (!me) return problem(c, "signed-out", purpose);
      personId = me.id;
    }

    const attempt: Attempt = {
      state: newToken(),
      nonce: newToken(),
      verifier: newToken(),
      purpose,
      personId,
      expiresAt: Date.now() + ATTEMPT_TTL_S * 1000,
    };
    setCookie(c, attemptCookieName(c), encodeAttempt(attempt), {
      ...attemptCookieOptions(c),
      maxAge: ATTEMPT_TTL_S,
    });
    const url = await authorizeUrl({
      clientId: config.clientId,
      redirectUri: redirectUri(c),
      state: attempt.state,
      nonce: attempt.nonce,
      verifier: attempt.verifier,
    });
    return c.redirect(url, 302);
  });

  routes.get("/callback", async (c) => {
    const config = googleConfig(c.env);
    if (!config) return c.notFound();
    if (await isRateLimited(c, "JOIN_LIMIT")) return c.redirect("/too-many-tries", 302);

    // One use only: the attempt is removed whatever happens next.
    const attempt = decodeAttempt(getCookie(c, attemptCookieName(c)));
    deleteCookie(c, attemptCookieName(c), attemptCookieOptions(c));
    const now = Date.now();
    const state = c.req.query("state");
    if (!attempt || attempt.expiresAt < now || !state || state !== attempt.state) {
      return problem(c, "expired", attempt?.purpose ?? "login");
    }
    const { purpose } = attempt;
    if (c.req.query("error")) return problem(c, "cancelled", purpose);
    const code = c.req.query("code");
    if (!code) return problem(c, "refused", purpose);

    const result = await exchangeCode(google, {
      ...config,
      code,
      verifier: attempt.verifier,
      redirectUri: redirectUri(c),
      nonce: attempt.nonce,
    });
    if (!result.ok) return problem(c, result.reason, purpose);
    const { identity } = result;

    if (purpose === "login") {
      const personId = await personByGoogleSub(c.env.PEOPLE, identity.sub);
      if (!personId) return c.redirect("/not-connected", 302);
      await startLogin(c, personId, now);
      if (await updateGoogleEmail(c.env.PEOPLE, personId, identity.email)) addAddressLater(c, personId);
      return c.redirect(await landingPath(c.env.DB, personId, now), 302);
    }

    // Connect: still the same person, on the same login, as when it started.
    const me = await resolvePerson(c, now);
    const loginId = getCookie(c, cookieName(c));
    if (!me || me.id !== attempt.personId || !isTokenShaped(loginId)) return problem(c, "signed-out", purpose);
    const outcome = await connectGoogle(c.env.PEOPLE, me.id, identity, await hashToken(loginId), now);
    if (outcome !== "connected") return problem(c, outcome, purpose);
    const landing = await landingPath(c.env.DB, me.id, now);
    if (!addressConfig(c.env) || (await emailsOff(c.env.DB, [me.id])).has(me.id)) return c.redirect(landing, 302);
    // Says once which email to expect, then goes on to the landing page.
    addAddressLater(c, me.id);
    return c.redirect(`/connected?${new URLSearchParams({ next: landing }).toString()}`, 302);
  });

  return routes;
}
