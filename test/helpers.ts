import { env } from "cloudflare:test";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type JWTPayload } from "jose";
import type { AdminLinkResponse, AdminPeopleResponse, AdminPerson, PartyView } from "../src/shared/api";
import { createApp } from "../src/worker/app";
import type { GoogleProvider } from "../src/worker/lib/google";

export const ORIGIN = "https://handa.test";
export const ADMIN_EMAIL = "admin@example.com";
export const TEAM_DOMAIN = "test-team.cloudflareaccess.com";
export const AUD = "test-aud";

// A stand-in for Cloudflare Access: our own key pair and key set.
const accessKeyPair = await generateKeyPair("RS256");
const accessJwk = { ...(await exportJWK(accessKeyPair.publicKey)), kid: "test-key", alg: "RS256" };
const localKeys = createLocalJWKSet({ keys: [accessJwk] });

// A stand-in for Google: our own signing keys and a token endpoint that knows
// only the codes a test registered. No test talks to Google.
export const GOOGLE_CLIENT_ID = "test-google-client-id";
const googleKeyPair = await generateKeyPair("RS256");
const googleJwk = { ...(await exportJWK(googleKeyPair.publicKey)), kid: "google-test-key", alg: "RS256" };

/** What the fake token endpoint answers for a code; each code works once. */
export const googleCodes = new Map<string, (form: URLSearchParams) => Response | Promise<Response>>();

export const fakeGoogle: GoogleProvider = {
  keys: createLocalJWKSet({ keys: [googleJwk] }),
  exchangeCode: async (form) => {
    const code = form.get("code") ?? "";
    const answer = googleCodes.get(code);
    googleCodes.delete(code);
    return answer ? answer(form) : Response.json({ error: "invalid_grant" }, { status: 400 });
  },
};

interface GoogleTokenOptions {
  sub: string;
  nonce: string;
  email?: string;
  emailVerified?: unknown;
  aud?: string;
  iss?: string;
  expiresIn?: string | number;
  privateKey?: CryptoKey;
}

/** Signs an ID token shaped like Google's. */
export async function googleIdToken(options: GoogleTokenOptions): Promise<string> {
  const payload: JWTPayload = {
    email: options.email ?? `${options.sub}@example.com`,
    email_verified: "emailVerified" in options ? options.emailVerified : true,
    nonce: options.nonce,
  };
  return new SignJWT(payload)
    .setProtectedHeader({ alg: "RS256", kid: "google-test-key" })
    .setSubject(options.sub)
    .setIssuer(options.iss ?? "https://accounts.google.com")
    .setAudience(options.aud ?? GOOGLE_CLIENT_ID)
    .setIssuedAt()
    .setExpirationTime(options.expiresIn ?? "5m")
    .sign(options.privateKey ?? googleKeyPair.privateKey);
}

/** The app wired to local key sets instead of Cloudflare's and Google's endpoints. */
export const testApp = createApp({ accessKeys: () => localKeys, google: fakeGoogle });

interface TokenOptions {
  email?: string;
  aud?: string;
  iss?: string;
  expiresIn?: string;
  privateKey?: CryptoKey;
}

/** Signs a JWT shaped like the one Access sends in Cf-Access-Jwt-Assertion. */
export async function accessJwt(options: TokenOptions = {}): Promise<string> {
  const payload: JWTPayload = { email: options.email ?? ADMIN_EMAIL, type: "app" };
  return new SignJWT(payload)
    .setProtectedHeader({ alg: "RS256", kid: "test-key" })
    .setIssuer(options.iss ?? `https://${TEAM_DOMAIN}`)
    .setAudience(options.aud ?? AUD)
    .setIssuedAt()
    .setExpirationTime(options.expiresIn ?? "5m")
    .sign(options.privateKey ?? accessKeyPair.privateKey);
}

interface AdminRequest {
  method?: string;
  body?: unknown;
  token?: string | null;
  env?: Partial<Env>;
  headers?: Record<string, string>;
}

/** Calls the admin API like the admin UI does behind Access. */
export async function adminRequest(path: string, request: AdminRequest = {}): Promise<Response> {
  const method = request.method ?? "GET";
  const headers: Record<string, string> = { ...request.headers };
  const token = request.token === undefined ? await accessJwt() : request.token;
  if (token) headers["Cf-Access-Jwt-Assertion"] = token;
  let body: string | undefined;
  if (method !== "GET") {
    headers["Origin"] ??= ORIGIN;
    headers["Content-Type"] ??= "application/json";
    body = JSON.stringify(request.body ?? {});
  }
  return testApp.request(`${ORIGIN}/api/admin${path}`, { method, headers, body }, { ...env, ...request.env });
}

/** Like adminRequest, but expects a 2xx response and returns its JSON. */
export async function adminJson<T>(path: string, request: AdminRequest = {}): Promise<T> {
  const res = await adminRequest(path, request);
  if (!res.ok) {
    throw new Error(`${request.method ?? "GET"} ${path} returned ${res.status}: ${await res.text()}`);
  }
  return res.json<T>();
}

// ---------- people and parties ----------

// Storage is shared by all tests in a run, and live names are unique, so
// every name gets a short unique suffix.
let counter = 0;
export function uniqueName(name: string): string {
  return `${name} ${++counter}${crypto.randomUUID().slice(0, 6)}`;
}

/**
 * Local rate limit windows are aligned to the clock (one per whole minute), so a
 * burst that crosses a minute boundary starts counting again halfway. Call this
 * before a burst: when the current window ends within `marginMs`, it waits for
 * the next one. Give the test a timeout above `marginMs`.
 */
export async function freshRateLimitWindow(marginMs = 10_000, periodMs = 60_000): Promise<void> {
  const left = periodMs - (Date.now() % periodMs);
  if (left < marginMs) await new Promise((resolve) => setTimeout(resolve, left + 50));
}

/** Timeout for a test that calls freshRateLimitWindow. */
export const RATE_LIMIT_TEST_TIMEOUT = 30_000;

export const HOUR = 60 * 60 * 1000;
export const DAY = 24 * HOUR;

/** Adds people through the admin API; returns them in the order given. */
export async function addPeople(...names: string[]): Promise<AdminPerson[]> {
  const unique = names.map(uniqueName);
  const { people } = await adminJson<AdminPeopleResponse>("/people", { method: "POST", body: { names: unique } });
  return unique.map((name) => people.find((person) => person.name === name)!);
}

interface PartyOptions {
  startsAt?: number;
  lockAt?: number;
  guests?: AdminPerson[];
}

/** Creates a party a week from now (lock a day earlier unless given) with these guests. */
export async function createParty(options: PartyOptions = {}): Promise<PartyView> {
  const startsAt = options.startsAt ?? Date.now() + 7 * DAY;
  const view = await adminJson<PartyView>("/parties", {
    method: "POST",
    body: { name: uniqueName("Party"), startsAt, lockAt: options.lockAt ?? startsAt - DAY },
  });
  if (!options.guests) return view;
  return setGuests(view.party.id, options.guests);
}

export function setGuests(partyId: string, guests: AdminPerson[]): Promise<PartyView> {
  return adminJson<PartyView>(`/parties/${partyId}/guests`, {
    method: "PUT",
    body: { personIds: guests.map((guest) => guest.id) },
  });
}

/** Moves a party into a phase by changing its times. */
export function setPhase(partyId: string, phase: "open" | "locked" | "over"): Promise<PartyView> {
  const now = Date.now();
  const times = {
    open: { startsAt: now + 7 * DAY, lockAt: now + 6 * DAY },
    locked: { startsAt: now + DAY, lockAt: now - HOUR },
    over: { startsAt: now - HOUR, lockAt: now - 2 * HOUR },
  }[phase];
  return adminJson<PartyView>(`/parties/${partyId}`, { method: "PATCH", body: times });
}

// ---------- links and logins ----------

/** Copies a person's link and returns its token. */
export async function linkToken(personId: string, path = "link"): Promise<string> {
  const { link } = await adminJson<AdminLinkResponse>(`/people/${personId}/${path}`, { method: "POST" });
  return link.slice(link.indexOf("/j/") + 3);
}

/** Opens a personal link like a browser does (without following the redirect). */
export async function openLink(
  token: string,
  headers: Record<string, string> = {},
  envOverrides: Partial<Env> = {},
): Promise<Response> {
  return testApp.request(`${ORIGIN}/j/${token}`, { redirect: "manual", headers }, { ...env, ...envOverrides });
}

/** "name=value" from a response's Set-Cookie header, ready for a Cookie header. */
export function cookieFrom(res: Response): string {
  return (res.headers.get("Set-Cookie") ?? "").split(";")[0] ?? "";
}

/** Copies and opens a person's link; returns the login cookie. */
export async function loginAs(person: AdminPerson): Promise<string> {
  return cookieFrom(await openLink(await linkToken(person.id)));
}

interface SiteRequest {
  method?: string;
  body?: unknown;
  cookie?: string | null;
  headers?: Record<string, string>;
}

/** Calls any path on the site, optionally logged in. */
export async function siteRequest(path: string, request: SiteRequest = {}): Promise<Response> {
  const method = request.method ?? "GET";
  const headers: Record<string, string> = { ...request.headers };
  if (request.cookie) headers["Cookie"] = request.cookie;
  let body: string | undefined;
  if (method !== "GET") {
    headers["Origin"] ??= ORIGIN;
    headers["Content-Type"] ??= "application/json";
    body = JSON.stringify(request.body ?? {});
  }
  return testApp.request(`${ORIGIN}${path}`, { method, headers, body }, env);
}

/** Like siteRequest on /api, but expects a 2xx response and returns its JSON. */
export async function apiJson<T>(path: string, request: SiteRequest = {}): Promise<T> {
  const res = await siteRequest(`/api${path}`, request);
  if (!res.ok) {
    throw new Error(`${request.method ?? "GET"} ${path} returned ${res.status}: ${await res.text()}`);
  }
  return res.json<T>();
}
