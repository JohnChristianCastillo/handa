import { createExecutionContext, createScheduledController, env, waitOnExecutionContext } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AdminPartyResponse, AdminPeopleResponse, AdminPerson, MyEmailStatus } from "../src/shared/api";
import clientSource from "../src/worker/lib/cloudflareAddresses.ts?raw";
import { addMissingAddresses, forgetAddresses } from "../src/worker/addresses";
import worker from "../src/worker/index";
import { addPeople, adminJson, apiJson, cookieFrom, createParty, DAY, googleCodes, googleIdToken, HOUR, loginAs, ORIGIN, testApp } from "./helpers";

const TOKEN = "test-addresses-token";
const ACCOUNT = "test-account";
const LIST_URL = `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/email/routing/addresses`;

// A stand-in for Cloudflare's address list. No test talks to Cloudflare.
let listed: Map<string, string | null>;
let calls: { method: string; url: URL; email?: string }[];
let answerPost: ((email: string) => Response | Promise<Response>) | null;
let answerGet: ((url: URL) => Response | null) | null;
let logged: string[];

const posts = (email?: string) => calls.filter((call) => call.method === "POST" && (!email || call.email === email));
const refusal = (status: number, code: number) =>
  Response.json({ success: false, errors: [{ code, message: "refused somebody@example.com" }] }, { status });

beforeEach(async () => {
  // Storage is shared by the tests: only the people of this test are connected.
  await env.PEOPLE.prepare("DELETE FROM google_account").run();
  forgetAddresses();
  listed = new Map();
  calls = [];
  answerPost = null;
  answerGet = null;
  logged = [];
  env.EMAIL_ADDRESSES_TOKEN = TOKEN;
  env.CLOUDFLARE_ACCOUNT_ID = ACCOUNT;
  for (const level of ["log", "info", "warn", "error"] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => void logged.push(args.map(String).join(" ")));
  }
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = new URL(input as string);
    const method = init?.method ?? "GET";
    expect(url.origin + url.pathname).toBe(LIST_URL);
    expect(new Headers(init?.headers).get("Authorization")).toBe(`Bearer ${TOKEN}`);
    const email = method === "POST" ? (JSON.parse(init?.body as string) as { email: string }).email : undefined;
    calls.push({ method, url, email });
    // A short pause, so two runs at once really overlap.
    await new Promise((resolve) => setTimeout(resolve, 5));
    if (email) {
      if (answerPost) return answerPost(email);
      listed.set(email, null);
      return Response.json({ success: true, errors: [], result: { email, verified: null } });
    }
    const special = answerGet?.(url);
    if (special) return special;
    // Like Cloudflare: only confirmed addresses unless asked otherwise.
    const wantVerified = (url.searchParams.get("verified") ?? "true") === "true";
    const perPage = Number(url.searchParams.get("per_page") ?? 20);
    const from = (Number(url.searchParams.get("page") ?? 1) - 1) * perPage;
    const rows = [...listed].filter(([, verified]) => (verified !== null) === wantVerified).slice(from, from + perPage);
    return Response.json({ success: true, errors: [], result: rows.map(([address, verified]) => ({ email: address, verified })) });
  });
});

afterEach(() => {
  // Whatever happened: only reading and adding, and nothing private in the log.
  expect(calls.every((call) => call.method === "GET" || call.method === "POST")).toBe(true);
  expect(logged.join("\n")).not.toMatch(/@example\.com|test-addresses-token/);
  vi.restoreAllMocks();
  env.EMAIL_ADDRESSES_TOKEN = "";
  env.CLOUDFLARE_ACCOUNT_ID = "";
});

let counter = 0;
const newEmail = () => `person${++counter}.${crypto.randomUUID().slice(0, 8)}@example.com`;

async function connectedPerson(email = newEmail()): Promise<{ person: AdminPerson; email: string }> {
  const [person] = await addPeople("Ana");
  await env.PEOPLE.prepare("INSERT INTO google_account (person_id, sub, email, connected_at) VALUES (?, ?, ?, ?)")
    .bind(person!.id, `sub-${email}`, email, Date.now())
    .run();
  return { person: person!, email };
}

/** A request with an execution context; also waits for what runs after the response. */
async function visit(path: string, init: RequestInit = {}): Promise<Response> {
  const ctx = createExecutionContext();
  const res = await testApp.request(`${ORIGIN}${path}`, { redirect: "manual", ...init }, env, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

async function googleFlow(purpose: "login" | "connect", sub: string, email: string, cookie = ""): Promise<Response> {
  const started = await visit(`/auth/google/start?for=${purpose}`, { headers: { Cookie: cookie } });
  const params = new URL(started.headers.get("Location")!).searchParams;
  const code = `code-${crypto.randomUUID()}`;
  const idToken = await googleIdToken({ sub, nonce: params.get("nonce")!, email });
  googleCodes.set(code, () => Response.json({ id_token: idToken }));
  return visit(`/auth/google/callback?code=${code}&state=${params.get("state")}`, {
    headers: { Cookie: [cookieFrom(started), cookie].filter(Boolean).join("; ") },
  });
}

const switchEmails = (cookie: string, on: boolean) =>
  visit("/api/me/emails", {
    method: "PUT",
    headers: { Cookie: cookie, Origin: ORIGIN, "Content-Type": "application/json" },
    body: JSON.stringify({ on }),
  });

const adminPeople = () => adminJson<AdminPeopleResponse>("/people");
const adminPerson = async (id: string) => (await adminPeople()).people.find((p) => p.id === id)!;

describe("adding addresses", () => {
  it("adds the address when someone connects, and says which email to expect", async () => {
    const [ana] = await addPeople("Ana");
    const cookie = await loginAs(ana!);
    const email = newEmail();
    const res = await googleFlow("connect", `sub-${email}`, email, cookie);
    expect(res.headers.get("Location")).toBe("/connected?next=%2F");
    expect(posts()).toHaveLength(1);
    expect(posts(email)).toHaveLength(1);
    expect(await apiJson<MyEmailStatus>("/me/email-status", { cookie })).toEqual({ status: "waiting", email });
  });

  it("lets connecting and logging in succeed when Cloudflare cannot be reached", async () => {
    answerGet = () => {
      throw new Error("connection lost");
    };
    const [ana] = await addPeople("Ana");
    const cookie = await loginAs(ana!);
    const email = newEmail();
    expect((await googleFlow("connect", `sub-${email}`, email, cookie)).status).toBe(302);
    const login = await googleFlow("login", `sub-${email}`, newEmail());
    expect(login.headers.get("Location")).toBe("/");
    expect(posts()).toHaveLength(0);
    expect(await apiJson<MyEmailStatus>("/me/email-status", { cookie })).toEqual({ status: null, email: null });

    // Cloudflare is back: the next hourly run adds it.
    answerGet = null;
    await addMissingAddresses(env, Date.now());
    expect(posts()).toHaveLength(1);
  });

  it("adds a changed address at login, and nothing when it is the same", async () => {
    const { email } = await connectedPerson();
    await googleFlow("login", `sub-${email}`, email);
    expect(calls).toHaveLength(0);
    const changed = newEmail();
    await googleFlow("login", `sub-${email}`, changed);
    expect(posts().map((call) => call.email)).toEqual([changed]);
  });

  it("never adds an address that is listed, confirmed or not, on any page and in any case", async () => {
    for (let i = 0; i < 60; i++) listed.set(`other${i}@example.com`, i % 2 ? null : "2026-12-01T00:00:00Z");
    for (let i = 60; i < 120; i++) listed.set(`other${i}@example.com`, null);
    const waiting = await connectedPerson();
    const confirmed = await connectedPerson(`Mixed.${newEmail()}`);
    listed.set(waiting.email, null);
    listed.set(confirmed.email.toLowerCase(), "2026-12-01T00:00:00Z");
    await addMissingAddresses(env, Date.now());
    expect(posts()).toHaveLength(0);
  });

  it("adds nothing when only part of the list could be read", async () => {
    await connectedPerson();
    answerGet = (url) => (url.searchParams.get("verified") === "false" ? refusal(500, 1000) : null);
    await addMissingAddresses(env, Date.now());
    expect(posts()).toHaveLength(0);
  });

  it("sends one request when several runs start at the same moment", async () => {
    const { person, email } = await connectedPerson();
    const now = Date.now();
    await Promise.all([addMissingAddresses(env, now), addMissingAddresses(env, now), addMissingAddresses(env, now, person.id)]);
    expect(posts(email)).toHaveLength(1);
  });

  it("tries a failed address again after a day, not sooner", async () => {
    const { email } = await connectedPerson();
    answerPost = () => refusal(503, 1000);
    const now = Date.now();
    await addMissingAddresses(env, now);
    await addMissingAddresses(env, now + HOUR);
    await addMissingAddresses(env, now + 23 * HOUR);
    expect(posts(email)).toHaveLength(1);
    answerPost = null;
    await addMissingAddresses(env, now + DAY);
    expect(posts(email)).toHaveLength(2);
    expect(listed.has(email)).toBe(true);
  });

  it("skips people with emails off, and adds them when they switch emails on", async () => {
    const [ana] = await addPeople("Ana");
    const cookie = await loginAs(ana!);
    await switchEmails(cookie, false);
    const email = newEmail();
    const res = await googleFlow("connect", `sub-${email}`, email, cookie);
    expect(res.headers.get("Location")).toBe("/");
    await addMissingAddresses(env, Date.now());
    expect(posts()).toHaveLength(0);
    await switchEmails(cookie, true);
    expect(posts(email)).toHaveLength(1);
  });

  it("goes on with the others when one is refused", async () => {
    const first = await connectedPerson();
    const second = await connectedPerson();
    answerPost = (email) => (email === first.email ? refusal(422, 2007) : Response.json({ success: true, result: {} }));
    await addMissingAddresses(env, Date.now());
    expect(posts(second.email)).toHaveLength(1);
  });

  it("runs from the Worker's hourly job, for people who are still connected", async () => {
    const { email } = await connectedPerson();
    const gone = await connectedPerson();
    await env.PEOPLE.prepare("UPDATE person SET removed_at = 1 WHERE id = ?").bind(gone.person.id).run();
    const ctx = createExecutionContext();
    await worker.scheduled(createScheduledController({ scheduledTime: new Date() }), env, ctx);
    await waitOnExecutionContext(ctx);
    expect(posts().map((call) => call.email)).toEqual([email]);
  });

  it("asks Cloudflare nothing without a token, without an account, or in development", async () => {
    const { person } = await connectedPerson();
    for (const off of [{ EMAIL_ADDRESSES_TOKEN: "" }, { CLOUDFLARE_ACCOUNT_ID: "" }, { ENVIRONMENT: "development" }]) {
      await addMissingAddresses({ ...env, ...off }, Date.now());
    }
    env.EMAIL_ADDRESSES_TOKEN = "";
    const shown = await adminPeople();
    expect(shown.emailCheck).toBeNull();
    expect(shown.people.find((p) => p.id === person.id)!.emailStatus).toBeNull();
    const [ana] = await addPeople("Ana");
    const email = newEmail();
    const res = await googleFlow("connect", `sub-${email}`, email, await loginAs(ana!));
    expect(res.headers.get("Location")).toBe("/");
    expect(calls).toHaveLength(0);
  });

  it("has a Cloudflare client that can only GET and POST", () => {
    expect(clientSource).toContain('method: "GET" | "POST"');
    expect(clientSource).not.toMatch(/["'`](PUT|PATCH|DELETE)["'`]/i);
    expect(clientSource.match(/\bfetch\(/g)).toHaveLength(1);
  });
});

describe("what the pages show", () => {
  it("shows my status until the address is confirmed", async () => {
    const [ana] = await addPeople("Ana");
    const cookie = await loginAs(ana!);
    const status = () => apiJson<MyEmailStatus>("/me/email-status", { cookie });
    expect((await status()).status).toBeNull(); // not connected
    const email = newEmail();
    await env.PEOPLE.prepare("INSERT INTO google_account (person_id, sub, email, connected_at) VALUES (?, ?, ?, 1)")
      .bind(ana!.id, `sub-${email}`, email)
      .run();
    expect((await status()).status).toBe("coming");
    await addMissingAddresses(env, Date.now());
    expect((await status()).status).toBe("waiting");

    listed.set(email, "2026-12-27T00:00:00Z");
    const later = Date.now() + 30_000;
    vi.spyOn(Date, "now").mockReturnValue(later);
    expect((await status()).status).toBe("confirmed");
  });

  it("shows the admin who gets emails, reading the list once in 5 minutes", async () => {
    const on = await connectedPerson();
    const waiting = await connectedPerson();
    const off = await connectedPerson();
    listed.set(on.email, "2026-12-01T00:00:00Z");
    listed.set(waiting.email, null);
    await env.DB.prepare("INSERT INTO email_setting (person_id, off_at) VALUES (?, 1)").bind(off.person.id).run();
    forgetAddresses(); // adding the people above already read the list
    const shown = await adminPeople();
    const statusOf = (id: string) => shown.people.find((p) => p.id === id)!.emailStatus;
    expect(shown.emailCheck).toBe("ok");
    expect([on, waiting, off].map(({ person }) => statusOf(person.id))).toEqual(["on", "waiting", "off"]);
    const before = calls.length;
    await adminPeople();
    expect(calls).toHaveLength(before);
    const later = Date.now() + 5 * 60_000 + 1;
    vi.spyOn(Date, "now").mockReturnValue(later);
    await adminPeople();
    expect(calls.length).toBeGreaterThan(before);
  });

  it("tells the admin why an address was refused, and nothing to the person", async () => {
    const refused = await connectedPerson();
    answerPost = () => refusal(422, 2007);
    await addMissingAddresses(env, Date.now());
    expect((await adminPerson(refused.person.id)).emailProblem).toEqual({ reason: "refused", code: 2007 });

    const noAccess = await connectedPerson();
    answerPost = () => refusal(403, 10000);
    await addMissingAddresses(env, Date.now());
    expect((await adminPerson(noAccess.person.id)).emailProblem).toEqual({ reason: "no_access", code: 10000 });

    for (let i = 0; i < 200; i++) listed.set(`other${i}@example.com`, "2026-12-01T00:00:00Z");
    const [ana] = await addPeople("Ana");
    const cookie = await loginAs(ana!);
    const email = newEmail();
    answerPost = () => refusal(400, 2009);
    await googleFlow("connect", `sub-${email}`, email, cookie);
    expect((await adminPerson(ana!.id)).emailProblem).toEqual({ reason: "limit", code: 2009 });
    expect((await apiJson<MyEmailStatus>("/me/email-status", { cookie })).status).toBeNull();
  });

  it("says when Cloudflare cannot be asked, and falls back to what sending showed", async () => {
    const { person } = await connectedPerson();
    answerGet = () => refusal(403, 10000);
    const shown = await adminPeople();
    expect(shown.emailCheck).toBe("no_access");
    expect(shown.people.find((p) => p.id === person.id)!.emailStatus).toBeNull();
    const party = await createParty({ guests: [person] });
    const view = await adminJson<AdminPartyResponse>(`/parties/${party.party.id}`);
    expect(view.emails.toInvite.map((p) => p.id)).toEqual([person.id]);
    expect(view.emails.waiting).toEqual([]);
  });

  it("says before emailing the guests who will be skipped", async () => {
    const on = await connectedPerson();
    const waiting = await connectedPerson();
    listed.set(on.email, "2026-12-01T00:00:00Z");
    listed.set(waiting.email, null);
    forgetAddresses(); // adding the people above already read the list
    const party = await createParty({ guests: [on.person, waiting.person] });
    const { emails } = await adminJson<AdminPartyResponse>(`/parties/${party.party.id}`);
    expect(emails.toInvite.map((p) => p.id)).toEqual([on.person.id]);
    expect(emails.waiting.map((p) => p.id)).toEqual([waiting.person.id]);
  });
});
