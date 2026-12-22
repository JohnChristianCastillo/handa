// The shared shopping list through the real API: who may do what, the lock not
// applying, the end of "upcoming", and two people acting at the same moment.

import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import type { AdminPerson, ParticipantPartyResponse, PartyView, ShoppingItem, ShoppingResponse } from "../src/shared/api";
import { LIMITS } from "../src/shared/rules";
import { addPeople, adminJson, adminRequest, apiJson, createParty, DAY, HOUR, loginAs, setGuests, setPhase, siteRequest } from "./helpers";

interface World {
  partyId: string;
  ana: AdminPerson;
  ben: AdminPerson;
  cy: AdminPerson;
  cookies: { ana: string; ben: string; cy: string };
}

/** Ana and Ben are guests, Cy is not. */
async function setup(): Promise<World> {
  const [ana, ben, cy] = await addPeople("Ana", "Ben", "Cy");
  const view = await createParty({ guests: [ana!, ben!] });
  return {
    partyId: view.party.id,
    ana: ana!,
    ben: ben!,
    cy: cy!,
    cookies: { ana: await loginAs(ana!), ben: await loginAs(ben!), cy: await loginAs(cy!) },
  };
}

function shop(w: World, rest = "") {
  return `/api/parties/${w.partyId}/shopping${rest}`;
}

async function addItem(w: World, cookie: string, name: string, extra: Record<string, unknown> = {}): Promise<ShoppingItem> {
  const view = await apiJson<PartyView>(`/parties/${w.partyId}/shopping`, { method: "POST", cookie, body: { name, ...extra } });
  return view.shopping.find((item) => item.name === name)!;
}

function call(w: World, cookie: string, method: string, rest: string, body?: unknown) {
  return siteRequest(shop(w, rest), { method, cookie, body });
}

async function itemNow(w: World, itemId: string): Promise<ShoppingItem | undefined> {
  const view = await apiJson<ParticipantPartyResponse>(`/parties/${w.partyId}`, { cookie: w.cookies.ana });
  return view.shopping.find((item) => item.id === itemId);
}

/** Moves the party so far back that it is no longer upcoming. */
function endParty(partyId: string) {
  const startsAt = Date.now() - 13 * HOUR;
  return adminJson(`/parties/${partyId}`, { method: "PATCH", body: { startsAt, lockAt: startsAt - DAY } });
}

describe("shopping list: guests", () => {
  it("lets every guest add items and mark any item, and shows them in the party view", async () => {
    const w = await setup();
    const rice = await addItem(w, w.cookies.ana, "Rice", { amount: " 2 kg ", dishId: null });
    expect(rice).toEqual({
      id: expect.any(String),
      name: "Rice",
      amount: "2 kg",
      dish: null,
      addedBy: { id: w.ana.id, name: w.ana.name },
      gettingBy: null,
      boughtBy: null,
      boughtAt: null,
      createdAt: expect.any(Number),
    });
    const res = await call(w, w.cookies.ben, "PUT", `/${rice.id}/bought`, {});
    expect(res.status).toBe(200);
    const view = await res.json<ParticipantPartyResponse>();
    expect(view.shopping[0]).toMatchObject({ boughtBy: { id: w.ben.id }, boughtAt: expect.any(Number) });
    const list = await apiJson<ShoppingResponse>(`/parties/${w.partyId}/shopping`, { cookie: w.cookies.ana });
    expect(list.items.map((item) => item.id)).toEqual([rice.id]);
    expect((await call(w, w.cookies.ana, "DELETE", `/${rice.id}/bought`)).status).toBe(200);
    expect(await itemNow(w, rice.id)).toMatchObject({ boughtBy: null, boughtAt: null });
  });

  it("lets only the adder edit and delete an item", async () => {
    const w = await setup();
    const rice = await addItem(w, w.cookies.ana, "Rice");
    expect((await call(w, w.cookies.ben, "PATCH", `/${rice.id}`, { name: "Brown rice" })).status).toBe(403);
    expect((await call(w, w.cookies.ben, "DELETE", `/${rice.id}`)).status).toBe(403);
    expect((await call(w, w.cookies.ana, "PATCH", `/${rice.id}`, { amount: "1 kg" })).status).toBe(200);
    expect(await itemNow(w, rice.id)).toMatchObject({ name: "Rice", amount: "1 kg" });
    expect((await call(w, w.cookies.ana, "PATCH", `/${rice.id}`, { amount: "" })).status).toBe(200);
    expect(await itemNow(w, rice.id)).toMatchObject({ amount: null });
    expect((await call(w, w.cookies.ana, "DELETE", `/${rice.id}`)).status).toBe(200);
    expect(await itemNow(w, rice.id)).toBeUndefined();
    expect((await call(w, w.cookies.ana, "DELETE", `/${rice.id}`)).status).toBe(404);
  });

  it("lets the host edit and delete anyone's item and clear who is getting it", async () => {
    const w = await setup();
    await adminJson(`/people/${w.ben.id}/me`, { method: "POST" });
    const rice = await addItem(w, w.cookies.ana, "Rice");
    const salt = await addItem(w, w.cookies.ana, "Salt");
    await call(w, w.cookies.ana, "PUT", `/${salt.id}/getting`, {});
    expect((await call(w, w.cookies.ben, "PATCH", `/${rice.id}`, { name: "Jasmine rice" })).status).toBe(200);
    expect((await call(w, w.cookies.ben, "DELETE", `/${salt.id}/getting`)).status).toBe(200);
    expect(await itemNow(w, salt.id)).toMatchObject({ gettingBy: null });
    const view = await apiJson<ParticipantPartyResponse>(`/parties/${w.partyId}`, { cookie: w.cookies.ben });
    expect(view.meIsHost).toBe(true);
    expect((await call(w, w.cookies.ben, "DELETE", `/${rice.id}`)).status).toBe(200);
  });

  it("keeps working after the lock and after the start, until 12 hours after the start", async () => {
    const w = await setup();
    const rice = await addItem(w, w.cookies.ana, "Rice");
    for (const phase of ["locked", "over"] as const) {
      await setPhase(w.partyId, phase);
      await addItem(w, w.cookies.ben, `Salt ${phase}`);
      expect((await call(w, w.cookies.ben, "PUT", `/${rice.id}/getting`, {})).status).toBe(200);
      expect((await call(w, w.cookies.ben, "DELETE", `/${rice.id}/getting`)).status).toBe(200);
      expect((await call(w, w.cookies.ana, "PATCH", `/${rice.id}`, { amount: phase })).status).toBe(200);
    }
  });

  it("is read-only once the party is no longer upcoming", async () => {
    const w = await setup();
    const rice = await addItem(w, w.cookies.ana, "Rice");
    await endParty(w.partyId);
    const refused = [
      await call(w, w.cookies.ana, "POST", "", { name: "Salt" }),
      await call(w, w.cookies.ana, "PATCH", `/${rice.id}`, { name: "Salt" }),
      await call(w, w.cookies.ana, "DELETE", `/${rice.id}`),
      await call(w, w.cookies.ana, "PUT", `/${rice.id}/getting`, {}),
      await call(w, w.cookies.ana, "PUT", `/${rice.id}/bought`, {}),
      await call(w, w.cookies.ana, "DELETE", `/${rice.id}/bought`),
    ];
    for (const res of refused) {
      expect(res.status).toBe(409);
      expect(await res.json()).toEqual({ error: "ended" });
    }
    // Still readable.
    expect((await siteRequest(shop(w), { cookie: w.cookies.ben })).status).toBe(200);
  });

  it("answers 404 to people who are not invited, for every route", async () => {
    const w = await setup();
    const rice = await addItem(w, w.cookies.ana, "Rice");
    const tries = [
      await call(w, w.cookies.cy, "GET", ""),
      await call(w, w.cookies.cy, "POST", "", { name: "Salt" }),
      await call(w, w.cookies.cy, "PATCH", `/${rice.id}`, { name: "Salt" }),
      await call(w, w.cookies.cy, "DELETE", `/${rice.id}`),
      await call(w, w.cookies.cy, "PUT", `/${rice.id}/getting`, {}),
      await call(w, w.cookies.cy, "DELETE", `/${rice.id}/getting`),
      await call(w, w.cookies.cy, "PUT", `/${rice.id}/bought`, {}),
      await call(w, w.cookies.cy, "DELETE", `/${rice.id}/bought`),
    ];
    for (const res of tries) expect(res.status).toBe(404);
    expect((await call(w, w.cookies.ana, "GET", "")).status).toBe(200);
    expect((await siteRequest(shop(w), {})).status).toBe(401);
  });

  it("checks names, amounts, dishes and the item limit", async () => {
    const w = await setup();
    expect((await call(w, w.cookies.ana, "POST", "", { name: " " })).status).toBe(400);
    expect((await call(w, w.cookies.ana, "POST", "", { name: "x".repeat(LIMITS.name + 1) })).status).toBe(400);
    expect((await call(w, w.cookies.ana, "POST", "", { name: "Rice", amount: "x".repeat(LIMITS.amount + 1) })).status).toBe(400);
    expect((await call(w, w.cookies.ana, "POST", "", { name: "Rice", dishId: "no-such-dish" })).status).toBe(409);
    const other = await createParty({ guests: [w.ana] });
    const otherIdea = (
      await apiJson<PartyView>(`/parties/${other.party.id}/ideas`, { method: "POST", cookie: w.cookies.ana, body: { name: "Soup", course: "starter" } })
    ).ideas[0]!;
    expect((await call(w, w.cookies.ana, "POST", "", { name: "Rice", dishId: otherIdea.id })).status).toBe(409);

    const now = Date.now();
    await env.DB.batch(
      Array.from({ length: LIMITS.itemsPerParty }, (_, i) =>
        env.DB.prepare(
          "INSERT INTO shopping_item (id, party_id, name, added_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
        ).bind(`${w.partyId}-filler-${i}`, w.partyId, `Item ${i}`, w.ana.id, now, now),
      ),
    );
    const full = await call(w, w.cookies.ana, "POST", "", { name: "One more" });
    expect(full.status).toBe(409);
    expect(await full.json()).toEqual({ error: "too_many_items" });
  });
});

describe("shopping list: at the same moment", () => {
  it("leaves an item bought by the first of two people marking it at once", async () => {
    const w = await setup();
    const rice = await addItem(w, w.cookies.ana, "Rice");
    const [a, b] = await Promise.all([
      call(w, w.cookies.ana, "PUT", `/${rice.id}/bought`, {}),
      call(w, w.cookies.ben, "PUT", `/${rice.id}/bought`, {}),
    ]);
    expect([a.status, b.status]).toEqual([200, 200]);
    const first = (await itemNow(w, rice.id))!;
    expect(first.boughtBy).not.toBeNull();
    // Marking again changes nothing: still bought by the first person.
    const again = first.boughtBy!.id === w.ana.id ? w.cookies.ben : w.cookies.ana;
    expect((await call(w, again, "PUT", `/${rice.id}/bought`, {})).status).toBe(200);
    expect(await itemNow(w, rice.id)).toMatchObject({ boughtBy: first.boughtBy, boughtAt: first.boughtAt });
  });

  it("gives an item to the first of two people taking it at once and tells the second who has it", async () => {
    const w = await setup();
    const rice = await addItem(w, w.cookies.ana, "Rice");
    const results = await Promise.all([
      call(w, w.cookies.ana, "PUT", `/${rice.id}/getting`, {}),
      call(w, w.cookies.ben, "PUT", `/${rice.id}/getting`, {}),
    ]);
    const statuses = results.map((res) => res.status).sort();
    expect(statuses).toEqual([200, 409]);
    const holder = (await itemNow(w, rice.id))!.gettingBy!;
    const loser = results.find((res) => res.status === 409)!;
    expect(await loser.json()).toEqual({ error: "getting", names: [holder.name] });
    // Saying it again yourself is fine.
    const holderCookie = holder.id === w.ana.id ? w.cookies.ana : w.cookies.ben;
    expect((await call(w, holderCookie, "PUT", `/${rice.id}/getting`, {})).status).toBe(200);
  });
});

describe("shopping list: getting it", () => {
  it("lets the person getting it take it back, but not someone else", async () => {
    const w = await setup();
    const rice = await addItem(w, w.cookies.ana, "Rice");
    await call(w, w.cookies.ben, "PUT", `/${rice.id}/getting`, {});
    expect((await call(w, w.cookies.ana, "DELETE", `/${rice.id}/getting`)).status).toBe(403);
    expect(await itemNow(w, rice.id)).toMatchObject({ gettingBy: { id: w.ben.id } });
    expect((await call(w, w.cookies.ben, "DELETE", `/${rice.id}/getting`)).status).toBe(200);
    expect(await itemNow(w, rice.id)).toMatchObject({ gettingBy: null });
    expect((await call(w, w.cookies.ana, "PUT", `/${rice.id}/getting`, {})).status).toBe(200);
  });

  it("lets someone else buy an item that a person was getting, and keeps who was getting it", async () => {
    const w = await setup();
    const rice = await addItem(w, w.cookies.ana, "Rice");
    await call(w, w.cookies.ben, "PUT", `/${rice.id}/getting`, {});
    expect((await call(w, w.cookies.ana, "PUT", `/${rice.id}/bought`, {})).status).toBe(200);
    expect(await itemNow(w, rice.id)).toMatchObject({ boughtBy: { id: w.ana.id }, gettingBy: { id: w.ben.id } });
    const res = await call(w, w.cookies.ana, "PUT", `/${rice.id}/getting`, {});
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "bought" });
    expect((await call(w, w.cookies.ana, "DELETE", `/${rice.id}/bought`)).status).toBe(200);
    expect(await itemNow(w, rice.id)).toMatchObject({ boughtBy: null, gettingBy: { id: w.ben.id } });
  });

  it("clears what an unticked guest was getting, but keeps the items they added", async () => {
    const w = await setup();
    const rice = await addItem(w, w.cookies.ben, "Rice");
    const salt = await addItem(w, w.cookies.ana, "Salt");
    const oil = await addItem(w, w.cookies.ana, "Oil");
    await call(w, w.cookies.ben, "PUT", `/${salt.id}/getting`, {});
    await call(w, w.cookies.ben, "PUT", `/${oil.id}/getting`, {});
    await call(w, w.cookies.ben, "PUT", `/${oil.id}/bought`, {});
    await setGuests(w.partyId, [w.ana]);
    const view = await apiJson<ParticipantPartyResponse>(`/parties/${w.partyId}`, { cookie: w.cookies.ana });
    const byId = new Map(view.shopping.map((item) => [item.id, item]));
    expect(byId.get(rice.id)).toMatchObject({ addedBy: { id: w.ben.id, name: w.ben.name } });
    expect(byId.get(salt.id)).toMatchObject({ gettingBy: null });
    // Already bought: stays as it was.
    expect(byId.get(oil.id)).toMatchObject({ gettingBy: { id: w.ben.id }, boughtBy: { id: w.ben.id } });
  });

  it("clears what a removed person was getting in parties that have not started", async () => {
    const w = await setup();
    const salt = await addItem(w, w.cookies.ana, "Salt");
    await call(w, w.cookies.ben, "PUT", `/${salt.id}/getting`, {});
    expect((await adminRequest(`/people/${w.ben.id}`, { method: "DELETE" })).status).toBe(204);
    expect(await itemNow(w, salt.id)).toMatchObject({ gettingBy: null });
  });
});

describe("shopping list: admin", () => {
  it("adds, marks, clears and deletes items as the host person", async () => {
    const w = await setup();
    await adminJson(`/people/${w.ana.id}/me`, { method: "POST" });
    let view = await adminJson<PartyView>(`/parties/${w.partyId}/shopping`, { method: "POST", body: { name: "Ice", amount: "2 bags" } });
    const ice = view.shopping.find((item) => item.name === "Ice")!;
    expect(ice.addedBy.id).toBe(w.ana.id);
    await call(w, w.cookies.ben, "PUT", `/${ice.id}/getting`, {});
    view = await adminJson<PartyView>(`/parties/${w.partyId}/shopping/${ice.id}/getting`, { method: "DELETE" });
    expect(view.shopping.find((item) => item.id === ice.id)!.gettingBy).toBeNull();
    view = await adminJson<PartyView>(`/parties/${w.partyId}/shopping/${ice.id}/bought`, { method: "PUT" });
    expect(view.shopping.find((item) => item.id === ice.id)!.boughtBy!.id).toBe(w.ana.id);
    view = await adminJson<PartyView>(`/parties/${w.partyId}/shopping/${ice.id}/bought`, { method: "DELETE" });
    expect(view.shopping.find((item) => item.id === ice.id)!.boughtBy).toBeNull();
    await endParty(w.partyId);
    view = await adminJson<PartyView>(`/parties/${w.partyId}/shopping/${ice.id}`, { method: "DELETE" });
    expect(view.shopping.find((item) => item.id === ice.id)).toBeUndefined();
    expect((await adminRequest(`/parties/${w.partyId}/shopping/${ice.id}`, { method: "DELETE" })).status).toBe(404);
  });
});

describe("shopping list: merged rows", () => {
  /** Two items with the same name as a merged row shows them, and a third with a different name. */
  async function soy(w: World) {
    const a = await addItem(w, w.cookies.ana, "Soy sauce", { amount: "1 cup" });
    const b = await addItem(w, w.cookies.ben, "soy  sauce", { amount: "5 tsp" });
    const rice = await addItem(w, w.cookies.ana, "Rice");
    return { a, b, rice };
  }
  function many(w: World, cookie: string, action: string, itemIds: string[]) {
    return call(w, cookie, "POST", "/many", { action, itemIds });
  }

  it("ticks only the items shown in the row, not one with the same name added in between", async () => {
    const w = await setup();
    const { a, b, rice } = await soy(w);
    const later = await addItem(w, w.cookies.ben, "SOY SAUCE");
    expect((await many(w, w.cookies.ben, "bought", [a.id, b.id])).status).toBe(200);
    expect(await itemNow(w, a.id)).toMatchObject({ boughtBy: { id: w.ben.id } });
    expect(await itemNow(w, b.id)).toMatchObject({ boughtBy: { id: w.ben.id } });
    expect(await itemNow(w, later.id)).toMatchObject({ boughtBy: null });
    expect(await itemNow(w, rice.id)).toMatchObject({ boughtBy: null });
    // Unticking puts the shown items back.
    expect((await many(w, w.cookies.ana, "notBought", [a.id, b.id])).status).toBe(200);
    expect(await itemNow(w, a.id)).toMatchObject({ boughtBy: null, boughtAt: null });
    expect(await itemNow(w, b.id)).toMatchObject({ boughtBy: null, boughtAt: null });
  });

  it("keeps an item that was already there bought by the first person", async () => {
    const w = await setup();
    const { a, b } = await soy(w);
    await call(w, w.cookies.ana, "PUT", `/${a.id}/bought`, {});
    expect((await many(w, w.cookies.ben, "bought", [a.id, b.id])).status).toBe(200);
    expect(await itemNow(w, a.id)).toMatchObject({ boughtBy: { id: w.ana.id } });
    expect(await itemNow(w, b.id)).toMatchObject({ boughtBy: { id: w.ben.id } });
  });

  it("changes nothing when one id is unknown, deleted or from another party", async () => {
    const w = await setup();
    const { a, b } = await soy(w);
    const other = await createParty({ guests: [w.ana] });
    const elsewhere = (await apiJson<PartyView>(`/parties/${other.party.id}/shopping`, { method: "POST", cookie: w.cookies.ana, body: { name: "Soy sauce" } })).shopping[0]!;
    await call(w, w.cookies.ben, "DELETE", `/${b.id}`);
    for (const action of ["bought", "getting"]) {
      for (const ids of [[a.id, "no-such-item"], [a.id, b.id], [a.id, elsewhere.id]]) {
        const res = await many(w, w.cookies.ana, action, ids);
        expect(res.status).toBe(404);
        expect(await res.json()).toEqual({ error: "not_found" });
      }
    }
    expect(await itemNow(w, a.id)).toMatchObject({ boughtBy: null, gettingBy: null });
  });

  it("gives a merged row to the first of two people taking it at once, and tells the second who has it", async () => {
    const w = await setup();
    const { a, b } = await soy(w);
    const results = await Promise.all([many(w, w.cookies.ana, "getting", [a.id, b.id]), many(w, w.cookies.ben, "getting", [b.id, a.id])]);
    expect(results.map((res) => res.status).sort()).toEqual([200, 409]);
    const holder = (await itemNow(w, a.id))!.gettingBy!;
    expect(await itemNow(w, b.id)).toMatchObject({ gettingBy: { id: holder.id } });
    const loser = results.find((res) => res.status === 409)!;
    expect(await loser.json()).toEqual({ error: "getting", names: [holder.name] });
  });

  it("takes all or nothing: the rest only when nobody else is getting part of it", async () => {
    const w = await setup();
    const { a, b } = await soy(w);
    await call(w, w.cookies.ben, "PUT", `/${a.id}/getting`, {});
    const res = await many(w, w.cookies.ana, "getting", [a.id, b.id]);
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "getting", names: [w.ben.name] });
    expect(await itemNow(w, b.id)).toMatchObject({ gettingBy: null });
    // "I'll get the rest": only the free items.
    expect((await many(w, w.cookies.ana, "getting", [b.id])).status).toBe(200);
    expect(await itemNow(w, b.id)).toMatchObject({ gettingBy: { id: w.ana.id } });
    // Taking back only drops your own; someone else's stays.
    expect((await many(w, w.cookies.ana, "drop", [a.id, b.id])).status).toBe(403);
    expect((await many(w, w.cookies.ana, "drop", [b.id])).status).toBe(200);
    expect(await itemNow(w, a.id)).toMatchObject({ gettingBy: { id: w.ben.id } });
    expect(await itemNow(w, b.id)).toMatchObject({ gettingBy: null });
  });

  it("refuses outsiders, bad bodies and a party that is over", async () => {
    const w = await setup();
    const { a, b } = await soy(w);
    expect((await many(w, w.cookies.cy, "bought", [a.id, b.id])).status).toBe(404);
    expect((await many(w, w.cookies.ana, "bought", [])).status).toBe(400);
    expect((await many(w, w.cookies.ana, "eat", [a.id])).status).toBe(400);
    expect((await call(w, w.cookies.ana, "POST", "/many", { action: "bought", itemIds: [a.id], extra: 1 })).status).toBe(400);
    await endParty(w.partyId);
    const res = await many(w, w.cookies.ana, "bought", [a.id, b.id]);
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "ended" });
    expect(await itemNow(w, a.id)).toMatchObject({ boughtBy: null });
  });

  it("handles a row of every item the party may hold, in one request", async () => {
    const w = await setup();
    const now = Date.now();
    const ids = Array.from({ length: LIMITS.itemsPerParty }, (_, i) => `${w.partyId}-same-${i}`);
    await env.DB.batch(
      ids.map((id) =>
        env.DB.prepare("INSERT INTO shopping_item (id, party_id, name, added_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)").bind(
          id,
          w.partyId,
          "Water",
          w.ana.id,
          now,
          now,
        ),
      ),
    );
    expect((await many(w, w.cookies.ben, "getting", ids)).status).toBe(200);
    const res = await many(w, w.cookies.ben, "bought", ids);
    expect(res.status).toBe(200);
    const items = ((await res.json()) as PartyView).shopping;
    expect(items).toHaveLength(LIMITS.itemsPerParty);
    expect(items.every((item) => item.boughtBy?.id === w.ben.id)).toBe(true);
    expect((await many(w, w.cookies.ben, "bought", [...ids, "one-too-many"])).status).toBe(400);
  });
});
