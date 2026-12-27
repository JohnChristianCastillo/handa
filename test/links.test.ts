import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import type { AdminLinkResponse, MeResponse } from "../src/shared/api";
import { deriveLinkToken } from "../src/worker/lib/links";
import { hashToken } from "../src/worker/lib/crypto";
import {
  addPeople,
  adminJson,
  adminRequest,
  apiJson,
  cookieFrom,
  createParty,
  DAY,
  freshRateLimitWindow,
  HOUR,
  linkToken,
  loginAs,
  openLink,
  ORIGIN,
  siteRequest,
  testApp,
  RATE_LIMIT_TEST_TIMEOUT,
} from "./helpers";

/** Google off, so a link goes straight to its landing page (the welcome page is tested in google.test.ts). */
const NO_GOOGLE = { GOOGLE_CLIENT_ID: "" };

describe("personal links", () => {
  it("are derived from the secret, the person and the version", async () => {
    const [ana] = await addPeople("Ana");
    const token = await linkToken(ana!.id);
    expect(token).toBe(await deriveLinkToken(env.LINK_SECRET, ana!.id, 1));
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it("come back the same when copied twice, and the database keeps only a hash", async () => {
    const [ana] = await addPeople("Ana");
    const first = await adminJson<AdminLinkResponse>(`/people/${ana!.id}/link`, { method: "POST" });
    const second = await adminJson<AdminLinkResponse>(`/people/${ana!.id}/link`, { method: "POST" });
    expect(second.link).toBe(first.link);
    expect(first.link.startsWith(`${ORIGIN}/j/`)).toBe(true);
    expect(second.person.hasLink).toBe(true);
    const token = first.link.slice(first.link.indexOf("/j/") + 3);
    const row = await env.PEOPLE.prepare("SELECT * FROM person WHERE id = ?").bind(ana!.id).first();
    expect(JSON.stringify(row)).not.toContain(token);
    expect(row?.["token_hash"]).toBe(await hashToken(token));
  });

  it("log in with a safe cookie and redirect without the token", async () => {
    const [ana] = await addPeople("Ana");
    const token = await linkToken(ana!.id);
    const res = await openLink(token, {}, NO_GOOGLE);
    expect(res.status).toBe(302);
    expect(res.headers.get("Location")).toBe("/");
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(res.headers.get("Referrer-Policy")).toBe("no-referrer");
    const setCookie = res.headers.get("Set-Cookie") ?? "";
    expect(setCookie).toMatch(/^__Host-handa=/);
    expect(setCookie).toMatch(/HttpOnly/i);
    expect(setCookie).toMatch(/Secure/i);
    expect(setCookie).toMatch(/SameSite=Lax/i);
    expect(setCookie).toMatch(/Path=\//i);
    expect(setCookie).toMatch(/Max-Age=34560000/i);
    expect(setCookie).not.toMatch(/Domain/i);
    expect(setCookie).not.toContain(token);

    const me = await apiJson<MeResponse>("/me", { cookie: cookieFrom(res) });
    expect(me.me).toEqual({ id: ana!.id, name: ana!.name });
    const login = await env.PEOPLE.prepare("SELECT app FROM login WHERE person_id = ?").bind(ana!.id).first();
    expect(login).toEqual({ app: "handa" });
  });

  it("go straight to the party when exactly one is upcoming", async () => {
    const [ana] = await addPeople("Ana");
    const token = await linkToken(ana!.id);
    const past = await createParty({ startsAt: Date.now() - DAY, guests: [ana!] });
    const one = await createParty({ guests: [ana!] });
    expect((await openLink(token, {}, NO_GOOGLE)).headers.get("Location")).toBe(`/p/${one.party.id}`);
    await createParty({ guests: [ana!] });
    expect((await openLink(token, {}, NO_GOOGLE)).headers.get("Location")).toBe("/");
    expect(past.party.id).toBeTruthy();
  });

  it("count a party as upcoming until 12 hours after its start when redirecting", async () => {
    const [ana] = await addPeople("Ana");
    const token = await linkToken(ana!.id);
    await createParty({ startsAt: Date.now() - 13 * HOUR, guests: [ana!] });
    const tonight = await createParty({ startsAt: Date.now() - HOUR, guests: [ana!] });
    expect((await openLink(token, {}, NO_GOOGLE)).headers.get("Location")).toBe(`/p/${tonight.party.id}`);
  });

  it("send invalid and malformed tokens to the error page without a cookie", async () => {
    for (const token of ["A".repeat(43), "short", "not%20a%20token"]) {
      const res = await openLink(token);
      expect(res.status).toBe(302);
      expect(res.headers.get("Location")).toBe("/link-invalid");
      expect(res.headers.get("Set-Cookie")).toBeNull();
    }
  });

  it("fail closed without LINK_SECRET", async () => {
    const [ana] = await addPeople("Ana");
    const token = await linkToken(ana!.id);
    for (const LINK_SECRET of ["", "too-short"]) {
      const res = await openLink(token, {}, { LINK_SECRET });
      expect(res.headers.get("Location")).toBe("/link-invalid");
      expect(res.headers.get("Set-Cookie")).toBeNull();
      const copy = await adminRequest(`/people/${ana!.id}/link`, { method: "POST", env: { LINK_SECRET } });
      expect(copy.status).toBe(503);
    }
  });

  it(
    "are rate limited per client",
    async () => {
      // An address no other test uses, so the count starts at zero.
      const ip = "198.51.100.21";
      await freshRateLimitWindow();
      const locations: (string | null)[] = [];
      for (let i = 0; i < 21; i++) locations.push((await openLink("short", { "CF-Connecting-IP": ip })).headers.get("Location"));
      expect(locations.slice(0, 20).every((location) => location === "/link-invalid")).toBe(true);
      expect(locations[20]).toBe("/too-many-tries");
    },
    RATE_LIMIT_TEST_TIMEOUT,
  );

  it("stop working, with all their logins, after a new link", async () => {
    const [ana] = await addPeople("Ana");
    const oldToken = await linkToken(ana!.id);
    const firstBrowser = cookieFrom(await openLink(oldToken));
    const secondBrowser = cookieFrom(await openLink(oldToken));
    expect(firstBrowser).not.toBe(secondBrowser);

    const newToken = await linkToken(ana!.id, "new-link");
    expect(newToken).not.toBe(oldToken);
    expect(newToken).toBe(await deriveLinkToken(env.LINK_SECRET, ana!.id, 2));
    expect((await openLink(oldToken)).headers.get("Location")).toBe("/link-invalid");
    for (const cookie of [firstBrowser, secondBrowser]) {
      const res = await siteRequest("/api/me", { cookie });
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({ error: "not_logged_in" });
    }
    // The new link works and copies the same again.
    expect(await linkToken(ana!.id)).toBe(newToken);
    expect((await siteRequest("/api/me", { cookie: cookieFrom(await openLink(newToken)) })).status).toBe(200);
  });

  it("stop working when the person is removed", async () => {
    const [ana] = await addPeople("Ana");
    const token = await linkToken(ana!.id);
    const cookie = cookieFrom(await openLink(token));
    expect((await adminRequest(`/people/${ana!.id}`, { method: "DELETE" })).status).toBe(204);
    expect((await siteRequest("/api/me", { cookie })).status).toBe(401);
    expect((await openLink(token)).headers.get("Location")).toBe("/link-invalid");
  });
});

describe("logins", () => {
  it("refuse the participant API without a cookie or with a made-up one", async () => {
    expect((await siteRequest("/api/me")).status).toBe(401);
    expect((await siteRequest("/api/me", { cookie: `__Host-handa=${"A".repeat(43)}` })).status).toBe(401);
    expect((await siteRequest("/api/parties/x")).status).toBe(401);
  });

  it("ignore logins of other apps", async () => {
    const [ana] = await addPeople("Ana");
    const cookie = await loginAs(ana!);
    await env.PEOPLE.prepare("UPDATE login SET app = 'regalo' WHERE person_id = ?").bind(ana!.id).run();
    expect((await siteRequest("/api/me", { cookie })).status).toBe(401);
  });

  it("renew the cookie at most once a day", async () => {
    const [ana] = await addPeople("Ana");
    const cookie = await loginAs(ana!);
    const fresh = await siteRequest("/api/me", { cookie });
    expect(fresh.headers.get("Set-Cookie")).toBeNull();

    const old = Date.now() - 2 * DAY;
    await env.PEOPLE.prepare("UPDATE login SET last_seen_at = ? WHERE person_id = ?").bind(old, ana!.id).run();
    const renewed = await siteRequest("/api/me", { cookie });
    expect(cookieFrom(renewed)).toBe(cookie);
    expect(renewed.headers.get("Set-Cookie")).toMatch(/Max-Age=34560000/);
    const row = await env.PEOPLE.prepare("SELECT last_seen_at FROM login WHERE person_id = ?")
      .bind(ana!.id)
      .first<{ last_seen_at: number }>();
    expect(row!.last_seen_at).toBeGreaterThan(old);
  });

  it("use a plain cookie name only over http in development", async () => {
    const [ana] = await addPeople("Ana");
    const token = await linkToken(ana!.id);
    const res = await testApp.request(
      `http://192.168.1.2:5173/j/${token}`,
      { redirect: "manual" },
      { ...env, ENVIRONMENT: "development" },
    );
    const setCookie = res.headers.get("Set-Cookie") ?? "";
    expect(setCookie).toMatch(/^handa=/);
    expect(setCookie).not.toMatch(/Secure/i);
  });
});
