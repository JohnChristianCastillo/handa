import { env } from "cloudflare:test";
import { generateKeyPair } from "jose";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AdminPeopleResponse, AdminPerson, MeResponse, PartyView } from "../src/shared/api";
import { codeChallenge } from "../src/worker/lib/google";
import {
  addPeople,
  adminJson,
  adminRequest,
  apiJson,
  cookieFrom,
  createParty,
  freshRateLimitWindow,
  GOOGLE_CLIENT_ID,
  googleCodes,
  googleIdToken,
  linkToken,
  loginAs,
  openLink,
  ORIGIN,
  RATE_LIMIT_TEST_TIMEOUT,
  siteRequest,
  testApp,
} from "./helpers";

const ATTEMPT_COOKIE = "__Host-handa-google";
const REDIRECT_URI = `${ORIGIN}/auth/google/callback`;

let counter = 0;
const newSub = () => `10${Date.now()}${++counter}${Math.floor(Math.random() * 1e6)}`;

type Purpose = "login" | "connect";

function request(path: string, cookies: string[] = [], headers: Record<string, string> = {}, envOverrides: Partial<Env> = {}) {
  const all = { ...headers };
  const cookie = cookies.filter(Boolean).join("; ");
  if (cookie) all["Cookie"] = cookie;
  return testApp.request(`${ORIGIN}${path}`, { redirect: "manual", headers: all }, { ...env, ...envOverrides });
}

function setCookie(res: Response, name: string): string | undefined {
  return res.headers.getSetCookie().find((line) => line.startsWith(`${name}=`));
}

interface Started {
  res: Response;
  google: URL;
  attempt: string;
  state: string;
  nonce: string;
}

async function start(purpose: Purpose, cookie?: string): Promise<Started> {
  const res = await request(`/auth/google/start?for=${purpose}`, cookie ? [cookie] : []);
  const google = new URL(res.headers.get("Location") ?? "", ORIGIN);
  const attempt = (setCookie(res, ATTEMPT_COOKIE) ?? "").split(";")[0] ?? "";
  return {
    res,
    google,
    attempt,
    state: google.searchParams.get("state") ?? "",
    nonce: google.searchParams.get("nonce") ?? "",
  };
}

/** Registers a code with the fake token endpoint that answers with this ID token. */
function answerCode(idToken: string): string {
  const code = `code-${newSub()}`;
  googleCodes.set(code, () => Response.json({ id_token: idToken, access_token: "access-token-never-used" }));
  return code;
}

interface FlowOptions {
  purpose: Purpose;
  sub: string;
  cookie?: string;
  email?: string;
}

/** The whole round trip: start, "Google" answers, callback. Returns the callback response. */
async function flow(options: FlowOptions): Promise<Response> {
  const started = await start(options.purpose, options.cookie);
  const idToken = await googleIdToken({ sub: options.sub, nonce: started.nonce, email: options.email });
  const code = answerCode(idToken);
  return request(`/auth/google/callback?code=${code}&state=${started.state}`, [started.attempt, options.cookie ?? ""]);
}

const connect = (cookie: string, sub: string, email?: string) => flow({ purpose: "connect", cookie, sub, email });
const loginWithGoogle = (sub: string, email?: string) => flow({ purpose: "login", sub, email });

async function person(id: string): Promise<AdminPerson> {
  const { people } = await adminJson<AdminPeopleResponse>("/people");
  return people.find((p) => p.id === id)!;
}

async function googleRows(): Promise<number> {
  const row = await env.PEOPLE.prepare("SELECT count(*) AS n FROM google_account").first<{ n: number }>();
  return row!.n;
}

async function loginRows(): Promise<number> {
  const row = await env.PEOPLE.prepare("SELECT count(*) AS n FROM login").first<{ n: number }>();
  return row!.n;
}

const meStatus = async (cookie: string) => (await siteRequest("/api/me", { cookie })).status;

afterEach(() => {
  vi.restoreAllMocks();
});

describe("google: start", () => {
  it("sends the browser to Google with PKCE, state, nonce and only openid email", async () => {
    const started = await start("login");
    expect(started.res.status).toBe(302);
    expect(started.res.headers.get("Cache-Control")).toBe("no-store");
    expect(started.google.origin + started.google.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    const params = started.google.searchParams;
    expect(params.get("client_id")).toBe(GOOGLE_CLIENT_ID);
    expect(params.get("redirect_uri")).toBe(REDIRECT_URI);
    expect(params.get("response_type")).toBe("code");
    expect(params.get("scope")).toBe("openid email");
    expect(params.get("code_challenge_method")).toBe("S256");
    expect(started.state).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(started.nonce).toMatch(/^[A-Za-z0-9_-]{43}$/);

    const line = setCookie(started.res, ATTEMPT_COOKIE)!;
    expect(line).toMatch(/HttpOnly/i);
    expect(line).toMatch(/Secure/i);
    expect(line).toMatch(/SameSite=Lax/i);
    expect(line).toMatch(/Path=\//);
    expect(line).toMatch(/Max-Age=600/);
    expect(line).not.toMatch(/Domain/i);

    // The verifier stays in the cookie; Google sees only its hash.
    const attempt = JSON.parse(atob(started.attempt.slice(ATTEMPT_COOKIE.length + 1))) as { verifier: string };
    expect(params.get("code_challenge")).toBe(await codeChallenge(attempt.verifier));
    expect(started.google.toString()).not.toContain(attempt.verifier);
  });

  it("answers 404 for an unknown purpose", async () => {
    expect((await request("/auth/google/start?for=signup")).status).toBe(404);
    expect((await request("/auth/google/start")).status).toBe(404);
  });

  it("needs a Handa login to connect", async () => {
    const started = await start("connect");
    expect(started.res.headers.get("Location")).toBe("/google-problem?reason=signed-out&for=connect");
    expect(started.attempt).toBe("");
  });

  it("is off when the client id or secret is missing, and links keep working", async () => {
    for (const missing of [{ GOOGLE_CLIENT_ID: "" }, { GOOGLE_CLIENT_SECRET: "" }]) {
      expect((await request("/auth/google/start?for=login", [], {}, missing)).status).toBe(404);
      expect((await request("/auth/google/callback?code=x&state=y", [], {}, missing)).status).toBe(404);
    }
    const [ana] = await addPeople("Ana");
    const res = await openLink(await linkToken(ana!.id), {}, { GOOGLE_CLIENT_ID: "" });
    expect(cookieFrom(res)).toMatch(/^__Host-handa=/);
  });

  it(
    "is rate limited with the link limit",
    async () => {
      const ip = "198.51.100.41";
      await freshRateLimitWindow();
      const locations: (string | null)[] = [];
      for (let i = 0; i < 21; i++) {
        const res = await request("/auth/google/start?for=login", [], { "CF-Connecting-IP": ip });
        locations.push(res.headers.get("Location"));
      }
      expect(locations.slice(0, 20).every((location) => location?.startsWith("https://accounts.google.com/"))).toBe(true);
      expect(locations[20]).toBe("/too-many-tries");
      const callback = await request("/auth/google/callback?code=x&state=y", [], { "CF-Connecting-IP": ip });
      expect(callback.headers.get("Location")).toBe("/too-many-tries");
    },
    RATE_LIMIT_TEST_TIMEOUT,
  );
});

describe("google: callback refusals", () => {
  async function callbackWith(started: Started, query: string, cookies = [started.attempt]) {
    return request(`/auth/google/callback?${query}`, cookies);
  }

  it("refuses a missing or different state, and an expired attempt, and removes the attempt", async () => {
    const started = await start("login");
    const code = answerCode(await googleIdToken({ sub: newSub(), nonce: started.nonce }));
    for (const res of [
      await callbackWith(started, `code=${code}&state=${started.state}`, []),
      await callbackWith(started, `code=${code}&state=wrong`),
      await callbackWith(started, `code=${code}`),
    ]) {
      expect(res.headers.get("Location")).toBe("/google-problem?reason=expired&for=login");
      expect(res.headers.get("Cache-Control")).toBe("no-store");
    }
    const removed = await callbackWith(started, `code=x&state=wrong`);
    expect(setCookie(removed, ATTEMPT_COOKIE)).toMatch(/Max-Age=0/);

    vi.useFakeTimers({ now: Date.now() + 11 * 60 * 1000, toFake: ["Date"] });
    try {
      const late = await callbackWith(started, `code=${code}&state=${started.state}`);
      expect(late.headers.get("Location")).toBe("/google-problem?reason=expired&for=login");
    } finally {
      vi.useRealTimers();
    }
  });

  it("says cancelled when the person backs out at Google", async () => {
    const started = await start("login");
    const res = await callbackWith(started, `error=access_denied&state=${started.state}`);
    expect(res.headers.get("Location")).toBe("/google-problem?reason=cancelled&for=login");
  });

  it("says unavailable when Google cannot be reached or fails, refused when it rejects the code", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const cases: [() => Response | Promise<Response>, string][] = [
      [() => Promise.reject(new TypeError("network")), "unavailable"],
      [() => new Response("oops", { status: 503 }), "unavailable"],
      [() => Response.json({ error: "invalid_grant" }, { status: 400 }), "refused"],
      [() => Response.json({ access_token: "no id token" }), "refused"],
    ];
    for (const [answer, reason] of cases) {
      const started = await start("connect", await loginAs((await addPeople("Ana"))[0]!));
      const code = `code-${newSub()}`;
      googleCodes.set(code, answer);
      const res = await callbackWith(started, `code=${code}&state=${started.state}`, [started.attempt]);
      // No login cookie on this callback, but the token step fails first for these.
      expect(res.headers.get("Location")).toBe(`/google-problem?reason=${reason}&for=connect`);
    }
  });

  it("sends the code, the verifier, the secret and the same redirect address to the token endpoint", async () => {
    const started = await start("login");
    const sub = newSub();
    let form: URLSearchParams | undefined;
    const code = `code-${newSub()}`;
    googleCodes.set(code, async (sent) => {
      form = sent;
      return Response.json({ id_token: await googleIdToken({ sub, nonce: started.nonce }) });
    });
    await callbackWith(started, `code=${code}&state=${started.state}`);
    const attempt = JSON.parse(atob(started.attempt.slice(ATTEMPT_COOKIE.length + 1))) as { verifier: string };
    expect(Object.fromEntries(form!)).toEqual({
      code,
      client_id: GOOGLE_CLIENT_ID,
      client_secret: "test-google-client-secret",
      redirect_uri: REDIRECT_URI,
      grant_type: "authorization_code",
      code_verifier: attempt.verifier,
    });
  });

  it("verifies the ID token: key, issuer, audience, expiry, nonce and a verified email", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const [ana] = await addPeople("Ana");
    const cookie = await loginAs(ana!);
    const { privateKey: otherKey } = await generateKeyPair("RS256");
    const bad: Omit<Parameters<typeof googleIdToken>[0], "sub" | "nonce">[] = [
      { privateKey: otherKey },
      { iss: "https://evil.example.com" },
      { aud: "someone-elses-client" },
      { expiresIn: Math.floor(Date.now() / 1000) - 60 },
      { emailVerified: false },
      { emailVerified: "true" },
    ];
    for (const options of [...bad, { wrongNonce: true }]) {
      const started = await start("connect", cookie);
      const nonce = "wrongNonce" in options ? "a-different-nonce" : started.nonce;
      const code = answerCode(await googleIdToken({ sub: newSub(), nonce, ...options }));
      const res = await request(`/auth/google/callback?code=${code}&state=${started.state}`, [started.attempt, cookie]);
      expect(res.headers.get("Location")).toBe("/google-problem?reason=refused&for=connect");
    }
    expect((await person(ana!.id)).googleEmail).toBeNull();
    expect(await meStatus(cookie)).toBe(200);
  });
});

describe("google: connect", () => {
  it("ends the old link and every other login, keeps this browser, and changes no party data", async () => {
    const [ana, ben] = await addPeople("Ana", "Ben");
    const view = await createParty({ guests: [ana!, ben!] });
    const partyId = view.party.id;
    const token = await linkToken(ana!.id);
    const otherDevice = cookieFrom(await openLink(token));
    const cookie = cookieFrom(await openLink(token));
    await apiJson(`/parties/${partyId}/ideas`, {
      method: "POST",
      cookie,
      body: { name: "Soup", course: "starter", claim: true },
    });
    await env.DB.prepare("UPDATE party_dish SET photo_id = 'photo-kept' WHERE party_id = ?").bind(partyId).run();
    const before = await apiJson<PartyView>(`/parties/${partyId}`, { cookie });

    const res = await connect(cookie, newSub(), "Ana@Example.com");
    expect(res.status).toBe(302);
    expect(res.headers.get("Location")).toBe(`/p/${partyId}`);
    expect(setCookie(res, ATTEMPT_COOKIE)).toMatch(/Max-Age=0/);

    expect(await meStatus(cookie)).toBe(200);
    expect(await meStatus(otherDevice)).toBe(401);
    expect((await openLink(token)).headers.get("Location")).toBe("/link-replaced");

    const after = await apiJson<PartyView>(`/parties/${partyId}`, { cookie });
    expect({ ...after, now: 0 }).toEqual({ ...before, now: 0 });
    expect(after.ideas[0]!.photoId).toBe("photo-kept");

    const stored = await person(ana!.id);
    expect(stored).toMatchObject({ googleEmail: "ana@example.com", hasLink: false, linkVersion: 2 });
    expect((await person(ben!.id)).googleEmail).toBeNull();
  });

  it("refuses a Google account that belongs to someone else, and changes nothing", async () => {
    const [ana, ben] = await addPeople("Ana", "Ben");
    const sub = newSub();
    await connect(await loginAs(ana!), sub);
    const benToken = await linkToken(ben!.id);
    const benCookie = cookieFrom(await openLink(benToken));
    const benOther = cookieFrom(await openLink(benToken));

    const res = await connect(benCookie, sub);
    expect(res.headers.get("Location")).toBe("/google-problem?reason=taken&for=connect");
    expect((await person(ben!.id)).googleEmail).toBeNull();
    expect(await meStatus(benOther)).toBe(200);
    expect(cookieFrom(await openLink(benToken))).toMatch(/^__Host-handa=/);
  });

  it("refuses a second Google account for the same person", async () => {
    const [ana] = await addPeople("Ana");
    const cookie = await loginAs(ana!);
    await connect(cookie, newSub(), "first@example.com");
    const res = await connect(cookie, newSub(), "second@example.com");
    expect(res.headers.get("Location")).toBe("/google-problem?reason=already&for=connect");
    expect((await person(ana!.id)).googleEmail).toBe("first@example.com");
  });

  it("lets only one of two people racing for the same Google account win", async () => {
    const [ana, ben] = await addPeople("Ana", "Ben");
    const anaToken = await linkToken(ana!.id);
    const benToken = await linkToken(ben!.id);
    const sub = newSub();
    const [anaRes, benRes] = await Promise.all([
      connect(cookieFrom(await openLink(anaToken)), sub),
      connect(cookieFrom(await openLink(benToken)), sub),
    ]);
    const locations = [anaRes.headers.get("Location"), benRes.headers.get("Location")];
    expect(locations.filter((location) => location === "/google-problem?reason=taken&for=connect")).toHaveLength(1);
    const owners = [(await person(ana!.id)).googleEmail, (await person(ben!.id)).googleEmail].filter(Boolean);
    expect(owners).toHaveLength(1);
    // The loser keeps their link.
    const loserToken = (await person(ana!.id)).googleEmail ? benToken : anaToken;
    expect(cookieFrom(await openLink(loserToken))).toMatch(/^__Host-handa=/);
  });

  it("refuses when the login changed between start and callback", async () => {
    const [ana, ben] = await addPeople("Ana", "Ben");
    const started = await start("connect", await loginAs(ana!));
    const code = answerCode(await googleIdToken({ sub: newSub(), nonce: started.nonce }));
    const res = await request(`/auth/google/callback?code=${code}&state=${started.state}`, [
      started.attempt,
      await loginAs(ben!),
    ]);
    expect(res.headers.get("Location")).toBe("/google-problem?reason=signed-out&for=connect");
    expect((await person(ana!.id)).googleEmail).toBeNull();
    expect((await person(ben!.id)).googleEmail).toBeNull();
  });
});

describe("google: login", () => {
  it("logs in a connected person, lands like a link, and keeps the email up to date", async () => {
    const [ana] = await addPeople("Ana");
    const view = await createParty({ guests: [ana!] });
    const sub = newSub();
    await connect(await loginAs(ana!), sub, "old@example.com");

    const res = await loginWithGoogle(sub, "New@Example.com");
    expect(res.headers.get("Location")).toBe(`/p/${view.party.id}`);
    const line = setCookie(res, "__Host-handa")!;
    expect(line).toMatch(/HttpOnly/i);
    expect(line).not.toMatch(/Domain/i);
    const me = await apiJson<MeResponse>("/me", { cookie: line.split(";")[0] });
    expect(me.me.id).toBe(ana!.id);
    expect((await person(ana!.id)).googleEmail).toBe("new@example.com");
  });

  it("sends an unknown Google account to /not-connected and stores nothing", async () => {
    const accounts = await googleRows();
    const logins = await loginRows();
    const res = await loginWithGoogle(newSub());
    expect(res.headers.get("Location")).toBe("/not-connected");
    expect(setCookie(res, "__Host-handa")).toBeUndefined();
    expect(await googleRows()).toBe(accounts);
    expect(await loginRows()).toBe(logins);
  });

  it("ends for a person who was removed", async () => {
    const [ana] = await addPeople("Ana");
    const sub = newSub();
    const cookie = await loginAs(ana!);
    await connect(cookie, sub);
    expect((await adminRequest(`/people/${ana!.id}`, { method: "DELETE" })).status).toBe(204);
    expect((await loginWithGoogle(sub)).headers.get("Location")).toBe("/not-connected");
    const row = await env.PEOPLE.prepare("SELECT 1 FROM google_account WHERE person_id = ?").bind(ana!.id).first();
    expect(row).toBeNull();
  });
});

describe("google: admin", () => {
  it("refuses Copy link for a connected person, and New link disconnects Google", async () => {
    const [ana] = await addPeople("Ana");
    const sub = newSub();
    const cookie = await loginAs(ana!);
    await connect(cookie, sub, "ana@example.com");

    const copy = await adminRequest(`/people/${ana!.id}/link`, { method: "POST" });
    expect(copy.status).toBe(409);
    expect(await copy.json()).toEqual({ error: "google_connected" });
    expect((await person(ana!.id)).hasLink).toBe(false);

    const token = await linkToken(ana!.id, "new-link");
    expect((await person(ana!.id)).googleEmail).toBeNull();
    expect(await meStatus(cookie)).toBe(401);
    expect((await loginWithGoogle(sub)).headers.get("Location")).toBe("/not-connected");
    expect(cookieFrom(await openLink(token))).toMatch(/^__Host-handa=/);

    // And they can connect again, with the same or another account.
    expect((await connect(await loginAs(ana!), sub)).status).toBe(302);
    expect((await person(ana!.id)).googleEmail).toBe(`${sub}@example.com`);
  });
});

describe("google: privacy", () => {
  it("never puts the account id, tokens or the code in a response or a log", async () => {
    const lines: string[] = [];
    for (const method of ["log", "info", "warn", "error", "debug"] as const) {
      vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
        lines.push(args.map(String).join(" "));
      });
    }
    const [ana] = await addPeople("Ana");
    const cookie = await loginAs(ana!);
    const sub = newSub();
    const email = `private-${++counter}@example.com`;
    const responses: Response[] = [];
    const secrets: string[] = [sub, "test-google-client-secret", "access-token-never-used"];

    for (const purpose of ["connect", "login", "login"] as const) {
      const started = await start(purpose, purpose === "connect" ? cookie : undefined);
      const idToken = await googleIdToken({ sub, nonce: started.nonce, email });
      const code = answerCode(idToken);
      secrets.push(idToken, code);
      responses.push(started.res);
      responses.push(await request(`/auth/google/callback?code=${code}&state=${started.state}`, [started.attempt, cookie]));
    }
    // A failing token endpoint and a bad token log something, but nothing from Google.
    const failing = await start("login");
    googleCodes.set("code-fails", () => new Response("down", { status: 500 }));
    responses.push(await request(`/auth/google/callback?code=code-fails&state=${failing.state}`, [failing.attempt]));
    const forged = await start("login");
    const forgedToken = await googleIdToken({ sub, nonce: "wrong", email });
    secrets.push(forgedToken);
    const forgedCode = answerCode(forgedToken);
    responses.push(await request(`/auth/google/callback?code=${forgedCode}&state=${forged.state}`, [forged.attempt]));

    responses.push(await adminRequest("/people"));
    const texts: string[] = [];
    for (const res of responses) {
      texts.push(JSON.stringify([...res.headers.entries()]), await res.text());
    }
    const everything = [...texts, ...lines].join("\n");
    for (const secret of secrets) expect(everything).not.toContain(secret);
    // The email shows only on the admin page, never in a log.
    expect(lines.join("\n")).not.toContain(email);
  });
});

describe("google: screens", () => {
  it("sends the first visit from a link to the welcome page, and later visits straight on", async () => {
    const [ana, ben] = await addPeople("Ana", "Ben");
    const party = await createParty({ guests: [ana!] });
    const token = await linkToken(ana!.id);
    const first = await openLink(token);
    expect(first.headers.get("Location")).toBe(`/welcome?next=${encodeURIComponent(`/p/${party.party.id}`)}`);
    const cookie = cookieFrom(first);
    expect(await meStatus(cookie)).toBe(200);

    // Same person on this device: no welcome.
    const again = await openLink(token, { Cookie: cookie });
    expect(again.headers.get("Location")).toBe(`/p/${party.party.id}`);

    // Someone else logged in on this device: welcome again.
    const benCookie = await loginAs(ben!);
    const other = await openLink(token, { Cookie: benCookie });
    expect(other.headers.get("Location")).toBe(`/welcome?next=${encodeURIComponent(`/p/${party.party.id}`)}`);
  });

  it("tells the old link of a connected person apart, and nothing else", async () => {
    const [ana] = await addPeople("Ana");
    const older = await linkToken(ana!.id);
    const before = await linkToken(ana!.id, "new-link");
    const cookie = cookieFrom(await openLink(before));
    expect(await openLink(older).then((res) => res.headers.get("Location"))).toBe("/link-invalid");
    expect((await connect(cookie, newSub())).status).toBe(302);

    const replaced = await openLink(before);
    expect(replaced.headers.get("Location")).toBe("/link-replaced");
    expect(replaced.headers.get("Set-Cookie")).toBeNull();
    expect((await openLink(older)).headers.get("Location")).toBe("/link-invalid");

    // "New link" disconnects Google: the link from before connecting is just invalid again.
    const fresh = await linkToken(ana!.id, "new-link");
    expect((await openLink(before)).headers.get("Location")).toBe("/link-invalid");
    expect((await openLink(fresh)).status).toBe(302);
  });

  it("says whether Google is on, for the signed-out page", async () => {
    const on = await siteRequest("/api/login-options");
    expect(on.status).toBe(200);
    expect(await on.json()).toEqual({ google: true });
    const off = await testApp.request(`${ORIGIN}/api/login-options`, {}, { ...env, GOOGLE_CLIENT_SECRET: "" });
    expect(await off.json()).toEqual({ google: false });
  });

  it("shows the connected address to its own person only", async () => {
    const [ana] = await addPeople("Ana");
    const cookie = await loginAs(ana!);
    expect((await apiJson<MeResponse>("/me", { cookie })).google).toEqual({ available: true, email: null });
    await connect(cookie, newSub(), "Ana@Example.com");
    expect((await apiJson<MeResponse>("/me", { cookie })).google).toEqual({ available: true, email: "ana@example.com" });
  });

  it("logs out this browser only, and refuses a logout from another site", async () => {
    const [ana] = await addPeople("Ana");
    const token = await linkToken(ana!.id);
    const cookie = cookieFrom(await openLink(token));
    const otherDevice = cookieFrom(await openLink(token));

    const foreign = await siteRequest("/api/logout", { method: "POST", cookie, headers: { Origin: "https://evil.test" } });
    expect(foreign.status).toBe(403);
    expect(await meStatus(cookie)).toBe(200);

    const res = await siteRequest("/api/logout", { method: "POST", cookie });
    expect(res.status).toBe(204);
    expect(res.headers.get("Set-Cookie")).toMatch(/^__Host-handa=;.*Max-Age=0/i);
    expect(await meStatus(cookie)).toBe(401);
    expect(await meStatus(otherDevice)).toBe(200);

    // Without a login it still answers, so the page can always go on.
    expect((await siteRequest("/api/logout", { method: "POST" })).status).toBe(204);
  });
});
