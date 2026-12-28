import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import type { MeResponse, ParticipantPartyResponse, PartyView } from "../src/shared/api";
import { LIMITS } from "../src/shared/rules";
import {
  addPeople,
  adminJson,
  apiJson,
  createParty,
  DAY,
  freshRateLimitWindow,
  HOUR,
  linkToken,
  loginAs,
  setPhase,
  siteRequest,
  RATE_LIMIT_TEST_TIMEOUT,
} from "./helpers";

describe("participant: who I am", () => {
  it("says whether I am the host", async () => {
    const [host, guest] = await addPeople("Host", "Guest");
    await createParty({ guests: [host!, guest!] });
    await adminJson(`/people/${host!.id}/me`, { method: "POST" });
    const isHost = async (cookie: string) => (await apiJson<MeResponse>("/me", { cookie })).isHost;
    expect(await isHost(await loginAs(host!))).toBe(true);
    expect(await isHost(await loginAs(guest!))).toBe(false);
  });
});

describe("participant: my parties", () => {
  it("lists upcoming and earlier parties with my own dishes only", async () => {
    const [ana, ben] = await addPeople("Ana", "Ben");
    const past = await createParty({ startsAt: Date.now() - 3 * DAY, guests: [ana!, ben!] });
    const soon = await createParty({ startsAt: Date.now() + 2 * DAY, guests: [ana!, ben!] });
    const later = await createParty({ startsAt: Date.now() + 9 * DAY, guests: [ana!] });
    const notMine = await createParty({ guests: [ben!] });
    const anaCookie = await loginAs(ana!);
    const benCookie = await loginAs(ben!);
    await apiJson(`/parties/${soon.party.id}/ideas`, {
      method: "POST",
      cookie: anaCookie,
      body: { name: "Soup", course: "starter", claim: true },
    });
    await apiJson(`/parties/${soon.party.id}/ideas`, {
      method: "POST",
      cookie: benCookie,
      body: { name: "Cake", course: "dessert", claim: true },
    });

    const me = await apiJson<MeResponse>("/me", { cookie: anaCookie });
    expect(me.me).toEqual({ id: ana!.id, name: ana!.name });
    expect(me.upcoming.map((p) => p.id)).toEqual([soon.party.id, later.party.id]);
    expect(me.earlier.map((p) => p.id)).toEqual([past.party.id]);
    expect(me.upcoming[0]!.myDishes).toEqual([{ id: expect.any(String), name: "Soup", course: "starter" }]);
    expect(me.upcoming[1]!.myDishes).toEqual([]);
    expect(JSON.stringify(me)).not.toContain(notMine.party.id);
    expect(JSON.stringify(me)).not.toContain("Cake");
  });

  it("shows a whole party to its guests: everyone's ideas and cooks", async () => {
    const [ana, ben] = await addPeople("Ana", "Ben");
    const view = await createParty({ guests: [ana!, ben!] });
    const benCookie = await loginAs(ben!);
    await adminJson(`/parties/${view.party.id}/ideas`, {
      method: "POST",
      body: { name: "Ham", course: "main", note: "  with honey  ", suggestedBy: ana!.id, claim: true },
    });
    const party = await apiJson<ParticipantPartyResponse>(`/parties/${view.party.id}`, { cookie: benCookie });
    expect(party.me.id).toBe(ben!.id);
    expect(party.guests.map((g) => g.id).sort()).toEqual([ana!.id, ben!.id].sort());
    expect(party.ideas).toEqual([
      {
        id: expect.any(String),
        name: "Ham",
        course: "main",
        note: "with honey",
        suggestedBy: { id: ana!.id, name: ana!.name },
        cooks: [{ id: ana!.id, name: ana!.name }],
        photoId: null,
        hasRecipe: false,
        createdAt: expect.any(Number),
      },
    ]);
    expect(Math.abs(party.now - Date.now())).toBeLessThan(60_000);
  });

  it("never sends tokens, hashes, login ids or other people's parties", async () => {
    const [ana, ben] = await addPeople("Ana", "Ben");
    const mine = await createParty({ guests: [ana!, ben!] });
    const theirs = await createParty({ guests: [ben!] });
    const anaToken = await linkToken(ana!.id);
    const benToken = await linkToken(ben!.id);
    const cookie = await loginAs(ana!);
    await apiJson(`/parties/${mine.party.id}/ideas`, { method: "POST", cookie, body: { name: "Soup", course: "starter" } });

    const secrets = [anaToken, benToken, theirs.party.id, cookie.split("=")[1]!];
    const { results } = await env.PEOPLE.prepare("SELECT token_hash, id_hash FROM person LEFT JOIN login ON login.person_id = person.id WHERE person.id IN (?, ?)")
      .bind(ana!.id, ben!.id)
      .all<{ token_hash: string | null; id_hash: string | null }>();
    for (const row of results) secrets.push(...[row.token_hash, row.id_hash].filter((v): v is string => v !== null));

    const bodies = [
      await (await siteRequest("/api/me", { cookie })).text(),
      await (await siteRequest(`/api/parties/${mine.party.id}`, { cookie })).text(),
      await (await siteRequest(`/api/parties/${theirs.party.id}`, { cookie })).text(),
    ];
    for (const body of bodies) {
      for (const secret of secrets) expect(body).not.toContain(secret);
      expect(body).not.toMatch(/token|hash|linkVersion/i);
    }
  });
});

describe("participant: ideas and claims", () => {
  async function partyWith(names: string[]) {
    const people = await addPeople(...names);
    const view = await createParty({ guests: people });
    const cookies = await Promise.all(people.map((person) => loginAs(person)));
    return { partyId: view.party.id, people, cookies };
  }

  it("adds an idea and takes it in one step, and validates the input", async () => {
    const { partyId, people, cookies } = await partyWith(["Ana"]);
    const p = `/api/parties/${partyId}/ideas`;
    const res = await siteRequest(p, { method: "POST", cookie: cookies[0], body: { name: "Soup", course: "starter", claim: true } });
    expect(res.status).toBe(201);
    const view = await res.json<PartyView>();
    expect(view.ideas[0]!.cooks.map((c) => c.id)).toEqual([people[0]!.id]);

    for (const body of [
      { name: "x".repeat(LIMITS.name + 1), course: "main" },
      { name: "  ", course: "main" },
      { name: "Soup", course: "snack" },
      { name: "Soup", course: "main", note: "x".repeat(LIMITS.note + 1) },
      { name: "Soup", course: "main", suggestedBy: people[0]!.id },
    ]) {
      expect((await siteRequest(p, { method: "POST", cookie: cookies[0], body })).status).toBe(400);
    }
    const ok = await siteRequest(p, {
      method: "POST",
      cookie: cookies[0],
      body: { name: "x".repeat(LIMITS.name), course: "main", note: "y".repeat(LIMITS.note) },
    });
    expect(ok.status).toBe(201);
  });

  it("edits and clears a note, and deleting my taken idea ends my claim", async () => {
    const { partyId, cookies } = await partyWith(["Ana"]);
    const p = `/parties/${partyId}/ideas`;
    const added = await apiJson<PartyView>(p, { method: "POST", cookie: cookies[0], body: { name: "Soup", course: "starter", note: "hot", claim: true } });
    const id = added.ideas[0]!.id;
    const edited = await apiJson<PartyView>(`${p}/${id}`, { method: "PATCH", cookie: cookies[0], body: { course: "main", note: "" } });
    expect(edited.ideas[0]).toMatchObject({ name: "Soup", course: "main", note: null });
    expect((await siteRequest(`/api${p}/${id}`, { method: "PATCH", cookie: cookies[0], body: {} })).status).toBe(400);
    const deleted = await apiJson<PartyView>(`${p}/${id}`, { method: "DELETE", cookie: cookies[0] });
    expect(deleted.ideas).toEqual([]);
    const me = await apiJson<MeResponse>("/me", { cookie: cookies[0] });
    expect(me.upcoming[0]!.myDishes).toEqual([]);
    expect((await siteRequest(`/api${p}/${id}/claim`, { method: "POST", cookie: cookies[0] })).status).toBe(404);
  });

  it("makes both people cooks when they take the same dish at the same moment", async () => {
    const { partyId, people, cookies } = await partyWith(["Ana", "Ben"]);
    const added = await apiJson<PartyView>(`/parties/${partyId}/ideas`, { method: "POST", cookie: cookies[0], body: { name: "Pie", course: "dessert" } });
    const path = `/parties/${partyId}/ideas/${added.ideas[0]!.id}/claim`;
    await Promise.all(cookies.map((cookie) => apiJson(path, { method: "POST", cookie })));
    const view = await apiJson<PartyView>(`/parties/${partyId}`, { cookie: cookies[0] });
    expect(view.ideas[0]!.cooks.map((c) => c.id).sort()).toEqual(people.map((p) => p.id).sort());
  });

  it("changes nothing when one person takes a dish twice, also at once", async () => {
    const { partyId, people, cookies } = await partyWith(["Ana"]);
    const added = await apiJson<PartyView>(`/parties/${partyId}/ideas`, { method: "POST", cookie: cookies[0], body: { name: "Pie", course: "dessert" } });
    const path = `/parties/${partyId}/ideas/${added.ideas[0]!.id}/claim`;
    await Promise.all([1, 2, 3].map(() => apiJson(path, { method: "POST", cookie: cookies[0] })));
    await apiJson(path, { method: "POST", cookie: cookies[0] });
    const view = await apiJson<PartyView>(`/parties/${partyId}`, { cookie: cookies[0] });
    expect(view.ideas[0]!.cooks.map((c) => c.id)).toEqual([people[0]!.id]);
    // Backing out twice is fine as well.
    await apiJson(path, { method: "DELETE", cookie: cookies[0] });
    const after = await apiJson<PartyView>(path, { method: "DELETE", cookie: cookies[0] });
    expect(after.ideas[0]!.cooks).toEqual([]);
  });

  it("refuses the author's edit once someone else took the idea", async () => {
    const { partyId, cookies } = await partyWith(["Ana", "Ben"]);
    const added = await apiJson<PartyView>(`/parties/${partyId}/ideas`, { method: "POST", cookie: cookies[0], body: { name: "Pie", course: "dessert" } });
    const id = added.ideas[0]!.id;
    await apiJson(`/parties/${partyId}/ideas/${id}/claim`, { method: "POST", cookie: cookies[1] });
    const res = await siteRequest(`/api/parties/${partyId}/ideas/${id}`, { method: "DELETE", cookie: cookies[0] });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "taken" });
    // Once Ben backs out, it is Ana's to change again.
    await apiJson(`/parties/${partyId}/ideas/${id}/claim`, { method: "DELETE", cookie: cookies[1] });
    expect((await siteRequest(`/api/parties/${partyId}/ideas/${id}`, { method: "DELETE", cookie: cookies[0] })).status).toBe(200);
  });

  it("allows at most 100 live ideas per party", async () => {
    const { partyId, people, cookies } = await partyWith(["Ana"]);
    const rows = Array.from({ length: LIMITS.ideasPerParty }, (_, i) => i);
    const now = Date.now();
    await env.DB.batch(
      rows.flatMap((i) => [
        env.DB.prepare("INSERT INTO dish (id, name, course, created_by, created_at) VALUES (?, ?, 'main', ?, ?)").bind(
          `${partyId}-d${i}`,
          `Dish ${i}`,
          people[0]!.id,
          now,
        ),
        env.DB.prepare(
          `INSERT INTO party_dish (id, party_id, dish_id, name, course, suggested_by, created_at, updated_at)
           VALUES (?, ?, ?, ?, 'main', ?, ?, ?)`,
        ).bind(`${partyId}-pd${i}`, partyId, `${partyId}-d${i}`, `Dish ${i}`, people[0]!.id, now, now),
      ]),
    );
    const body = { name: "One too many", course: "main" };
    const res = await siteRequest(`/api/parties/${partyId}/ideas`, { method: "POST", cookie: cookies[0], body });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "too_many_ideas" });
    // A deleted idea frees a place.
    await apiJson(`/parties/${partyId}/ideas/${partyId}-pd0`, { method: "DELETE", cookie: cookies[0] });
    expect((await siteRequest(`/api/parties/${partyId}/ideas`, { method: "POST", cookie: cookies[0], body })).status).toBe(201);
  });

  it("keeps a party that just started on top, but read-only", async () => {
    const { partyId, cookies } = await partyWith(["Ana"]);
    await apiJson(`/parties/${partyId}/ideas`, { method: "POST", cookie: cookies[0], body: { name: "Pie", course: "dessert" } });
    await setPhase(partyId, "over");
    const view = await apiJson<PartyView>(`/parties/${partyId}`, { cookie: cookies[0] });
    expect(view.ideas).toHaveLength(1);
    const me = await apiJson<MeResponse>("/me", { cookie: cookies[0] });
    expect(me.upcoming.map((p) => p.id)).toEqual([partyId]);
    const res = await siteRequest(`/api/parties/${partyId}/ideas`, {
      method: "POST",
      cookie: cookies[0],
      body: { name: "Late pie", course: "dessert" },
    });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "started" });
  });

  it("moves a party to earlier 12 hours after its start", async () => {
    const [ana] = await addPeople("Ana");
    const now = Date.now();
    const elevenHours = await createParty({ startsAt: now - 11 * HOUR, guests: [ana!] });
    const thirteenHours = await createParty({ startsAt: now - 13 * HOUR, guests: [ana!] });
    const me = await apiJson<MeResponse>("/me", { cookie: await loginAs(ana!) });
    expect(me.upcoming.map((p) => p.id)).toEqual([elevenHours.party.id]);
    expect(me.earlier.map((p) => p.id)).toEqual([thirteenHours.party.id]);
  });

  it("needs the same origin and JSON for writes", async () => {
    const { partyId, cookies } = await partyWith(["Ana"]);
    const p = `/api/parties/${partyId}/ideas`;
    const body = { name: "Soup", course: "main" };
    expect((await siteRequest(p, { method: "POST", cookie: cookies[0], body, headers: { Origin: "https://evil.test" } })).status).toBe(403);
    expect((await siteRequest(p, { method: "POST", cookie: cookies[0], body, headers: { "Content-Type": "text/plain" } })).status).toBe(415);
  });

  it(
    "rate limits writes per client",
    async () => {
      const { partyId, cookies } = await partyWith(["Ana"]);
      // An address no other test uses, so the count starts at zero.
      const headers = { "CF-Connecting-IP": "203.0.113.61" };
      await freshRateLimitWindow();
      const statuses: number[] = [];
      for (let i = 0; i < 61; i++) {
        const res = await siteRequest(`/api/parties/${partyId}/ideas/none/claim`, { method: "DELETE", cookie: cookies[0], headers });
        statuses.push(res.status);
      }
      expect(statuses.slice(0, 60).every((status) => status === 404)).toBe(true);
      expect(statuses[60]).toBe(429);
    },
    RATE_LIMIT_TEST_TIMEOUT,
  );
});
