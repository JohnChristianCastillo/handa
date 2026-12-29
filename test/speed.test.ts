import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import type { AdminPerson, KitchenResponse, MeResponse, ParticipantPartyResponse } from "../src/shared/api";
import { addPeople, adminJson, apiJson, createParty, loginAs, ORIGIN, siteRequest, testApp } from "./helpers";

/** What every query waits here before it runs, so that queries asked together also overlap. */
const DELAY_MS = 25;

/**
 * Both databases with a slow line. `rounds()` says how many times in a row an
 * answer had to wait: queries under way at the same time are one round.
 */
function slowDatabases() {
  let finished = 0;
  const wait = async <T>(run: () => Promise<T>): Promise<T> => {
    const round = finished + 1;
    await new Promise((resolve) => setTimeout(resolve, DELAY_MS));
    const result = await run();
    finished = Math.max(finished, round);
    return result;
  };
  const real = new WeakMap<object, D1PreparedStatement>();
  const slowStatement = (statement: D1PreparedStatement): D1PreparedStatement => {
    const slow = {
      bind: (...values: unknown[]) => slowStatement(statement.bind(...values)),
      first: () => wait(() => statement.first()),
      run: () => wait(() => statement.run()),
      all: () => wait(() => statement.all()),
    } as unknown as D1PreparedStatement;
    real.set(slow, statement);
    return slow;
  };
  const slowDatabase = (db: D1Database) =>
    ({
      prepare: (sql: string) => slowStatement(db.prepare(sql)),
      batch: (statements: D1PreparedStatement[]) => wait(() => db.batch(statements.map((one) => real.get(one)!))),
    }) as unknown as D1Database;
  return { bindings: { DB: slowDatabase(env.DB), PEOPLE: slowDatabase(env.PEOPLE) }, rounds: () => finished };
}

async function roundsFor(path: string, cookie: string, status = 200): Promise<number> {
  const { bindings, rounds } = slowDatabases();
  const res = await testApp.request(`${ORIGIN}/api${path}`, { headers: { Cookie: cookie } }, { ...env, ...bindings });
  expect(res.status).toBe(status);
  return rounds();
}

async function withKitchen(person: AdminPerson): Promise<void> {
  await adminJson(`/people/${person.id}/kitchen`, { method: "PUT" });
}

describe("waiting for the databases", () => {
  it("takes few rounds, the login check included", async () => {
    const [ana] = await addPeople("Ana");
    await withKitchen(ana!);
    const cookie = await loginAs(ana!);
    const { party } = await createParty({ guests: [ana!] });
    await apiJson(`/parties/${party.id}/ideas`, { method: "POST", cookie, body: { name: "Flan", course: "dessert", claim: true } });
    const { recipe } = await apiJson<{ recipe: { id: string } }>("/recipes", { method: "POST", cookie, body: { name: "Flan", course: "dessert" } });
    // The first time, the kitchen still has to be made.
    await apiJson<KitchenResponse>("/kitchen", { cookie });

    const paths = {
      "/me": 2,
      [`/parties/${party.id}`]: 3,
      "/kitchen": 3,
      "/kitchen/calendar?from=2026-12-28&to=2027-01-03": 3,
      "/kitchen/days/2026-12-29": 3,
      "/recipes": 3,
      [`/recipes/${recipe.id}`]: 3,
    };
    for (const [path, most] of Object.entries(paths)) {
      expect(await roundsFor(path, cookie), path).toBeLessThanOrEqual(most);
    }
  });

  it("never sends what was read for someone without access", async () => {
    const [ana, ben] = await addPeople("Ana", "Ben");
    await withKitchen(ana!);
    const cookie = await loginAs(ana!);
    const stranger = await loginAs(ben!);
    const { party } = await createParty({ guests: [ana!] });
    const { recipe } = await apiJson<{ recipe: { id: string } }>("/recipes", { method: "POST", cookie, body: { name: "Flan", course: "dessert" } });
    await apiJson(`/recipes/${recipe.id}/shared`, { method: "PUT", cookie, body: { with: "everyone" } });
    const paths = [`/parties/${party.id}`, "/recipes", "/recipes/export", `/recipes/${recipe.id}`, "/kitchen", "/kitchen/calendar?from=2026-12-28&to=2027-01-03", "/kitchen/days/2026-12-29"];
    for (const path of paths) {
      expect(await (await siteRequest(`/api${path}`)).json()).toEqual({ error: "not_logged_in" });
      const res = await siteRequest(`/api${path}`, { cookie: stranger });
      expect([path, res.status, await res.json()]).toEqual([path, 404, { error: "not_found" }]);
    }
  });

  it("answers the same as before with everything asked at once", async () => {
    const [ana, ben] = await addPeople("Ana", "Ben");
    const cookie = await loginAs(ana!);
    const { party } = await createParty({ guests: [ana!, ben!] });
    const me = await apiJson<MeResponse>("/me", { cookie });
    expect(me).toMatchObject({ me: { id: ana!.id, name: ana!.name }, kitchen: false, isAdmin: false, google: { email: null }, emails: { on: true } });
    expect(me.upcoming.map((one) => one.id)).toEqual([party.id]);
    const view = await apiJson<ParticipantPartyResponse>(`/parties/${party.id}`, { cookie });
    expect(view.guests.map((guest) => guest.name).sort()).toEqual([ana!.name, ben!.name].sort());
  });
});

describe("Server-Timing", () => {
  it("says how long an answer took and how long the databases, in numbers only", async () => {
    const [ana] = await addPeople("Ana");
    const { bindings } = slowDatabases();
    const res = await testApp.request(`${ORIGIN}/api/me`, { headers: { Cookie: await loginAs(ana!) } }, { ...env, ...bindings });
    const [, total, db] = /^total;dur=(\d+), db;dur=(\d+)$/.exec(res.headers.get("Server-Timing") ?? "") ?? [];
    // Two rounds; what runs side by side counts once.
    expect(Number(db)).toBeGreaterThanOrEqual(2 * DELAY_MS - 5);
    expect(Number(total)).toBeGreaterThanOrEqual(Number(db));
  });

  it("is on refusals too, and not on personal links", async () => {
    expect((await siteRequest("/api/me")).headers.get("Server-Timing")).toMatch(/^total;dur=\d+, db;dur=0$/);
    expect((await siteRequest("/api/nothing")).headers.has("Server-Timing")).toBe(true);
    expect((await siteRequest("/j/unknown")).headers.has("Server-Timing")).toBe(false);
  });
});

describe("built files", () => {
  const YEAR = "public, max-age=31536000, immutable";
  /** Like Cloudflare: a file that is not there gets index.html, with the headers for its path. */
  const assets = {
    fetch: (request: Request) =>
      Promise.resolve(
        new URL(request.url).pathname === "/assets/index-abc.js"
          ? new Response("app", { headers: { "Content-Type": "text/javascript", "Cache-Control": YEAR } })
          : new Response("<!doctype html>", { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": YEAR } }),
      ),
  } as unknown as Fetcher;
  const get = (path: string) => testApp.request(`${ORIGIN}${path}`, {}, { ...env, ASSETS: assets });

  it("are kept for a year", async () => {
    const res = await get("/assets/index-abc.js");
    expect([res.status, res.headers.get("Cache-Control"), await res.text()]).toEqual([200, YEAR, "app"]);
  });

  it("that do not exist are a 404 that is never kept", async () => {
    const res = await get("/assets/index-old.js");
    expect([res.status, res.headers.get("Cache-Control")]).toEqual([404, "no-store"]);
    expect(await res.text()).not.toContain("<");
  });
});
