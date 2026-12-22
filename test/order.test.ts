// The host's order of dishes within a course, through the real API: who may
// change it (in every phase), that everyone sees it, and that it survives new,
// deleted and moved ideas.

import { afterEach, describe, expect, it, vi } from "vitest";
import type { PartyView } from "../src/shared/api";
import type { Course } from "../src/shared/rules";
import { addPeople, adminJson, adminRequest, apiJson, createParty, loginAs, setPhase, siteRequest } from "./helpers";

interface World {
  partyId: string;
  /** Desserts A, B, C (oldest first), all by Ana. */
  ids: { a: string; b: string; c: string };
  cookies: { ana: string; ben: string; host: string; ed: string };
}

let clock = Date.parse("2026-12-01T10:00:00Z");

/** Each idea one minute after the last, so "oldest first" is well defined. */
async function addIdea(w: Pick<World, "partyId" | "cookies">, name: string, course: Course = "dessert"): Promise<string> {
  clock += 60_000;
  vi.setSystemTime(clock);
  const view = await apiJson<PartyView>(`/parties/${w.partyId}/ideas`, {
    method: "POST",
    cookie: w.cookies.ana,
    body: { name, course },
  });
  return view.ideas.find((idea) => idea.name === name)!.id;
}

/** Ana, Ben and the host are guests, Ed is not. */
async function setup(): Promise<World> {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(clock);
  const [ana, ben, host, ed] = await addPeople("Ana", "Ben", "Host", "Ed");
  await adminJson(`/people/${host!.id}/me`, { method: "POST" });
  const view = await createParty({ guests: [ana!, ben!, host!] });
  const cookies = { ana: await loginAs(ana!), ben: await loginAs(ben!), host: await loginAs(host!), ed: await loginAs(ed!) };
  const base = { partyId: view.party.id, cookies };
  const a = await addIdea(base, "A");
  const b = await addIdea(base, "B");
  const c = await addIdea(base, "C");
  return { ...base, ids: { a, b, c } };
}

function order(w: World, cookie: string, ids: string[], course: Course = "dessert") {
  return siteRequest(`/api/parties/${w.partyId}/order`, { method: "PUT", cookie, body: { course, ids } });
}

async function names(w: World, cookie: string, course: Course = "dessert"): Promise<string[]> {
  const view = await apiJson<PartyView>(`/parties/${w.partyId}`, { cookie });
  return view.ideas.filter((idea) => idea.course === course).map((idea) => idea.name);
}

afterEach(() => {
  vi.useRealTimers();
});

describe("dish order: who may change it", () => {
  it("lists dishes oldest first until the host changes the order, then everyone sees the new one", async () => {
    const w = await setup();
    expect(await names(w, w.cookies.ana)).toEqual(["A", "B", "C"]);

    const res = await order(w, w.cookies.host, [w.ids.c, w.ids.a, w.ids.b]);
    expect(res.status).toBe(200);
    const body = await res.json<PartyView>();
    expect(body.ideas.filter((idea) => idea.course === "dessert").map((idea) => idea.name)).toEqual(["C", "A", "B"]);
    for (const cookie of [w.cookies.ana, w.cookies.ben, w.cookies.host]) {
      expect(await names(w, cookie)).toEqual(["C", "A", "B"]);
    }
    const admin = await adminJson<PartyView>(`/parties/${w.partyId}`);
    expect(admin.ideas.map((idea) => idea.name)).toEqual(["C", "A", "B"]);
  });

  it("refuses other guests with 403, even the author, and outsiders with 404", async () => {
    const w = await setup();
    expect((await order(w, w.cookies.ana, [w.ids.c, w.ids.b, w.ids.a])).status).toBe(403);
    expect((await order(w, w.cookies.ben, [w.ids.c, w.ids.b, w.ids.a])).status).toBe(403);
    expect((await order(w, w.cookies.ed, [w.ids.c, w.ids.b, w.ids.a])).status).toBe(404);
    expect(await names(w, w.cookies.ana)).toEqual(["A", "B", "C"]);
  });

  it("lets the host and the admin change it in every phase", async () => {
    const w = await setup();
    for (const phase of ["locked", "over"] as const) {
      await setPhase(w.partyId, phase);
      expect((await order(w, w.cookies.host, [w.ids.b, w.ids.c, w.ids.a])).status).toBe(200);
      expect(await names(w, w.cookies.ben)).toEqual(["B", "C", "A"]);
      const res = await adminRequest(`/parties/${w.partyId}/order`, {
        method: "PUT",
        body: { course: "dessert", ids: [w.ids.a, w.ids.b, w.ids.c] },
      });
      expect(res.status).toBe(200);
      expect(await names(w, w.cookies.ben)).toEqual(["A", "B", "C"]);
    }
  });

  it("refuses ids that are not live dishes of that course, and changes nothing", async () => {
    const w = await setup();
    const main = await addIdea(w, "Adobo", "main");
    const other = await createParty({});
    const strange = [
      [w.ids.a, w.ids.a],
      [w.ids.a, "unknown"],
      [w.ids.a, main],
      [other.party.id],
    ];
    for (const ids of strange) {
      const res = await order(w, w.cookies.host, ids);
      expect(res.status).toBe(409);
      expect(await res.json()).toEqual({ error: "order_changed" });
    }
    // A deleted dish is no longer live.
    await siteRequest(`/api/parties/${w.partyId}/ideas/${w.ids.c}`, { method: "DELETE", cookie: w.cookies.ana });
    expect((await order(w, w.cookies.host, [w.ids.c, w.ids.a])).status).toBe(409);
    expect(await names(w, w.cookies.ana)).toEqual(["A", "B"]);
    // A dish of the right course, but given as another course.
    expect((await order(w, w.cookies.host, [w.ids.a], "main")).status).toBe(409);
    expect((await order(w, w.cookies.host, [], "dessert")).status).toBe(400);
  });
});

describe("dish order: survives changes", () => {
  it("puts a new idea and live dishes missing from the list at the end", async () => {
    const w = await setup();
    // B was added by someone else while the host was moving C up.
    expect((await order(w, w.cookies.host, [w.ids.c, w.ids.a])).status).toBe(200);
    expect(await names(w, w.cookies.ben)).toEqual(["C", "A", "B"]);
    await addIdea(w, "D");
    expect(await names(w, w.cookies.ben)).toEqual(["C", "A", "B", "D"]);
  });

  it("keeps the order when an idea is deleted", async () => {
    const w = await setup();
    await order(w, w.cookies.host, [w.ids.c, w.ids.b, w.ids.a]);
    await siteRequest(`/api/parties/${w.partyId}/ideas/${w.ids.b}`, { method: "DELETE", cookie: w.cookies.ana });
    expect(await names(w, w.cookies.ben)).toEqual(["C", "A"]);
  });

  it("puts a dish moved to another course at the end there, and keeps both orders", async () => {
    const w = await setup();
    clock += 60_000;
    const later = await addIdea(w, "Turon", "main");
    const older = await addIdea(w, "Adobo", "main");
    await order(w, w.cookies.host, [w.ids.c, w.ids.b, w.ids.a]);
    await order(w, w.cookies.host, [older, later], "main");

    // A is the oldest dish of all, but lands after the main course's dishes.
    clock += 60_000;
    vi.setSystemTime(clock);
    const res = await siteRequest(`/api/parties/${w.partyId}/ideas/${w.ids.a}`, {
      method: "PATCH",
      cookie: w.cookies.ana,
      body: { course: "main" },
    });
    expect(res.status).toBe(200);
    expect(await names(w, w.cookies.ben, "main")).toEqual(["Adobo", "Turon", "A"]);
    expect(await names(w, w.cookies.ben)).toEqual(["C", "B"]);

    // Also through the admin, into a course nobody has ordered yet.
    await adminJson(`/parties/${w.partyId}/ideas/${w.ids.c}`, { method: "PATCH", body: { course: "side" } });
    await addIdea(w, "Lumpia", "side");
    expect(await names(w, w.cookies.ben, "side")).toEqual(["C", "Lumpia"]);

    // An edit that keeps the course keeps the place.
    await siteRequest(`/api/parties/${w.partyId}/ideas/${older}`, {
      method: "PATCH",
      cookie: w.cookies.ana,
      body: { name: "Chicken adobo", course: "main" },
    });
    expect(await names(w, w.cookies.ben, "main")).toEqual(["Chicken adobo", "Turon", "A"]);
  });

  it("does not change updatedAt or anything else about the dishes", async () => {
    const w = await setup();
    const before = await apiJson<PartyView>(`/parties/${w.partyId}`, { cookie: w.cookies.ben });
    await order(w, w.cookies.host, [w.ids.b, w.ids.a, w.ids.c]);
    const after = await apiJson<PartyView>(`/parties/${w.partyId}`, { cookie: w.cookies.ben });
    const byId = (view: PartyView) => Object.fromEntries(view.ideas.map((idea) => [idea.id, idea]));
    expect(byId(after)).toEqual(byId(before));
  });
});
