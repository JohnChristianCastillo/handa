// Ingredients of a dish through the real API: they are shopping items linked to
// the dish, saved with a new idea, changed by the dish's author and cooks, and
// partly deleted with the dish.

import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import type { AdminPerson, Idea, ParticipantPartyResponse, PartyView, ShoppingItem, ShoppingResponse } from "../src/shared/api";
import { LIMITS } from "../src/shared/rules";
import { addPeople, adminJson, apiJson, createParty, DAY, HOUR, loginAs, setPhase, siteRequest } from "./helpers";

interface World {
  partyId: string;
  ana: AdminPerson;
  ben: AdminPerson;
  dee: AdminPerson;
  cookies: { ana: string; ben: string; dee: string };
}

/** Ana, Ben and Dee are guests. */
async function setup(): Promise<World> {
  const [ana, ben, dee] = await addPeople("Ana", "Ben", "Dee");
  const view = await createParty({ guests: [ana!, ben!, dee!] });
  return {
    partyId: view.party.id,
    ana: ana!,
    ben: ben!,
    dee: dee!,
    cookies: { ana: await loginAs(ana!), ben: await loginAs(ben!), dee: await loginAs(dee!) },
  };
}

function call(w: World, cookie: string, method: string, path: string, body?: unknown) {
  return siteRequest(`/api/parties/${w.partyId}${path}`, { method, cookie, body });
}

async function addIdea(w: World, cookie: string, body: Record<string, unknown>): Promise<{ view: ParticipantPartyResponse; idea: Idea }> {
  const view = await apiJson<ParticipantPartyResponse>(`/parties/${w.partyId}/ideas`, { method: "POST", cookie, body: { course: "main", ...body } });
  return { view, idea: view.ideas.find((idea) => idea.name === body.name)! };
}

async function current(w: World): Promise<ParticipantPartyResponse> {
  return apiJson<ParticipantPartyResponse>(`/parties/${w.partyId}`, { cookie: w.cookies.ana });
}

function ingredientsOf(view: PartyView, ideaId: string): ShoppingItem[] {
  return view.shopping.filter((item) => item.dish?.id === ideaId);
}

describe("ingredients: saved with a new idea", () => {
  it("saves them in the typed order, linked to the dish, with 'already have it' ticked by the author", async () => {
    const w = await setup();
    const { view, idea } = await addIdea(w, w.cookies.ana, {
      name: "Adobo",
      ingredients: [{ name: "Chicken", amount: " 1 kg " }, { name: "Soy sauce", amount: "" }, { name: "Bay leaves", have: true }],
    });
    const items = ingredientsOf(view, idea.id);
    expect(items.map((item) => [item.name, item.amount])).toEqual([
      ["Chicken", "1 kg"],
      ["Soy sauce", null],
      ["Bay leaves", null],
    ]);
    expect(items.every((item) => item.addedBy.id === w.ana.id && item.dish?.name === "Adobo")).toBe(true);
    expect(items[2]).toMatchObject({ boughtBy: { id: w.ana.id }, boughtAt: expect.any(Number) });
    expect(items[0]).toMatchObject({ boughtBy: null, gettingBy: null });
  });

  it("saves nothing when one ingredient is invalid", async () => {
    const w = await setup();
    const bad = [
      [{ name: "Chicken" }, { name: "  " }],
      [{ name: "Chicken" }, { name: "Salt", amount: "x".repeat(LIMITS.amount + 1) }],
      [{ name: "Chicken", extra: true }],
      Array.from({ length: LIMITS.ingredientsPerDish + 1 }, (_, i) => ({ name: `Thing ${i}` })),
    ];
    for (const ingredients of bad) {
      const res = await call(w, w.cookies.ana, "POST", "/ideas", { name: "Adobo", course: "main", ingredients });
      expect(res.status).toBe(400);
    }
    const view = await current(w);
    expect(view.ideas).toEqual([]);
    expect(view.shopping).toEqual([]);
  });

  it("refuses the idea when its ingredients would overfill the shopping list", async () => {
    const w = await setup();
    const now = Date.now();
    await env.DB.batch(
      Array.from({ length: LIMITS.itemsPerParty - 1 }, (_, i) =>
        env.DB.prepare(
          "INSERT INTO shopping_item (id, party_id, name, added_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
        ).bind(`fill-${w.partyId}-${i}`, w.partyId, `Thing ${i}`, w.ana.id, now, now),
      ),
    );
    const res = await call(w, w.cookies.ana, "POST", "/ideas", { name: "Adobo", course: "main", ingredients: [{ name: "A" }, { name: "B" }] });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "too_many_items" });
    expect((await current(w)).ideas).toEqual([]);
  });

  it("lets the admin add an idea with ingredients for a guest", async () => {
    const w = await setup();
    const view = await adminJson<PartyView>(`/parties/${w.partyId}/ideas`, {
      method: "POST",
      body: { name: "Pancit", course: "side", suggestedBy: w.ben.id, ingredients: [{ name: "Noodles", amount: "2 packs" }] },
    });
    expect(ingredientsOf(view, view.ideas[0]!.id)).toMatchObject([{ name: "Noodles", amount: "2 packs", addedBy: { id: w.ben.id } }]);
  });
});

describe("ingredients: one row on two screens", () => {
  it("shows a tick in the dish on the Shopping tab and the other way round", async () => {
    const w = await setup();
    const { idea, view } = await addIdea(w, w.cookies.ana, { name: "Adobo", ingredients: [{ name: "Chicken" }] });
    const chicken = ingredientsOf(view, idea.id)[0]!;
    expect((await call(w, w.cookies.ben, "PUT", `/shopping/${chicken.id}/bought`, {})).status).toBe(200);
    const list = await apiJson<ShoppingResponse>(`/parties/${w.partyId}/shopping`, { cookie: w.cookies.dee });
    expect(list.items).toMatchObject([{ id: chicken.id, dish: { id: idea.id }, boughtBy: { id: w.ben.id } }]);
    expect((await call(w, w.cookies.dee, "DELETE", `/shopping/${chicken.id}/bought`)).status).toBe(200);
    expect(ingredientsOf(await current(w), idea.id)[0]).toMatchObject({ boughtBy: null });
  });

  it("lets anyone add an ingredient to a dish, up to 40 per dish", async () => {
    const w = await setup();
    const ingredients = Array.from({ length: LIMITS.ingredientsPerDish - 1 }, (_, i) => ({ name: `Thing ${i}` }));
    const { idea } = await addIdea(w, w.cookies.ana, { name: "Feast", ingredients });
    const { idea: other } = await addIdea(w, w.cookies.ana, { name: "Rice" });
    expect((await call(w, w.cookies.dee, "POST", "/shopping", { name: "Salt", dishId: idea.id })).status).toBe(201);
    const full = await call(w, w.cookies.dee, "POST", "/shopping", { name: "Pepper", dishId: idea.id });
    expect(full.status).toBe(409);
    expect(await full.json()).toEqual({ error: "too_many_ingredients" });
    // Moving another item onto the full dish is refused too; an item already on it may stay.
    const view = await apiJson<PartyView>(`/parties/${w.partyId}/shopping`, { method: "POST", cookie: w.cookies.dee, body: { name: "Water", dishId: other.id } });
    const water = view.shopping.find((item) => item.name === "Water")!;
    expect((await call(w, w.cookies.dee, "PATCH", `/shopping/${water.id}`, { dishId: idea.id })).status).toBe(409);
    const salt = view.shopping.find((item) => item.name === "Salt")!;
    expect((await call(w, w.cookies.dee, "PATCH", `/shopping/${salt.id}`, { name: "Sea salt", dishId: idea.id })).status).toBe(200);
  });
});

describe("ingredients: who may change them", () => {
  it("lets the author and the cooks of a dish edit and delete all its ingredients", async () => {
    const w = await setup();
    const { idea } = await addIdea(w, w.cookies.ana, { name: "Adobo" });
    await apiJson(`/parties/${w.partyId}/shopping`, { method: "POST", cookie: w.cookies.ben, body: { name: "Soy sauce", dishId: idea.id } });
    const view = await apiJson<PartyView>(`/parties/${w.partyId}/shopping`, { method: "POST", cookie: w.cookies.ben, body: { name: "Ice" } });
    const soy = view.shopping.find((item) => item.name === "Soy sauce")!;
    const ice = view.shopping.find((item) => item.name === "Ice")!;

    // Ana suggested the dish: she may change its ingredients, but not Ben's other items.
    expect((await call(w, w.cookies.ana, "PATCH", `/shopping/${soy.id}`, { amount: "1 bottle" })).status).toBe(200);
    expect((await call(w, w.cookies.ana, "PATCH", `/shopping/${ice.id}`, { amount: "2 bags" })).status).toBe(403);

    // Dee may once she makes it, and no longer after backing out.
    expect((await call(w, w.cookies.dee, "PATCH", `/shopping/${soy.id}`, { name: "Dark soy sauce" })).status).toBe(403);
    expect((await call(w, w.cookies.dee, "POST", `/ideas/${idea.id}/claim`, {})).status).toBe(200);
    expect((await call(w, w.cookies.dee, "PATCH", `/shopping/${soy.id}`, { name: "Dark soy sauce" })).status).toBe(200);
    expect((await call(w, w.cookies.dee, "DELETE", `/ideas/${idea.id}/claim`)).status).toBe(200);
    expect((await call(w, w.cookies.dee, "DELETE", `/shopping/${soy.id}`)).status).toBe(403);

    expect((await call(w, w.cookies.ana, "DELETE", `/shopping/${soy.id}`)).status).toBe(200);
    expect((await current(w)).shopping.map((item) => item.name)).toEqual(["Ice"]);
  });

  it("keeps the ingredients read-only once the party is no longer upcoming", async () => {
    const w = await setup();
    const { idea, view } = await addIdea(w, w.cookies.ana, { name: "Adobo", claim: true, ingredients: [{ name: "Chicken" }] });
    const chicken = ingredientsOf(view, idea.id)[0]!;
    const startsAt = Date.now() - 13 * HOUR;
    await adminJson(`/parties/${w.partyId}`, { method: "PATCH", body: { startsAt, lockAt: startsAt - DAY } });
    for (const [method, path, body] of [
      ["PATCH", `/shopping/${chicken.id}`, { name: "Pork" }],
      ["DELETE", `/shopping/${chicken.id}`, undefined],
      ["POST", "/shopping", { name: "Salt", dishId: idea.id }],
      ["PUT", `/shopping/${chicken.id}/bought`, {}],
    ] as const) {
      const res = await call(w, w.cookies.ana, method, path, body);
      expect(res.status).toBe(409);
      expect(await res.json()).toEqual({ error: "ended" });
    }
  });
});

describe("ingredients: deleting the dish", () => {
  it("deletes the free ingredients and keeps the ones someone has or is getting, without the dish", async () => {
    const w = await setup();
    const { idea, view } = await addIdea(w, w.cookies.ana, {
      name: "Adobo",
      ingredients: [{ name: "Chicken" }, { name: "Soy sauce" }, { name: "Bay leaves", have: true }],
    });
    const [chicken, soy, bay] = ingredientsOf(view, idea.id);
    expect((await call(w, w.cookies.ben, "PUT", `/shopping/${soy!.id}/getting`, {})).status).toBe(200);
    expect((await call(w, w.cookies.ana, "DELETE", `/ideas/${idea.id}`)).status).toBe(200);

    const after = await current(w);
    expect(after.shopping.find((item) => item.id === chicken!.id)).toBeUndefined();
    expect(after.shopping.find((item) => item.id === soy!.id)).toMatchObject({ dish: null, gettingBy: { id: w.ben.id } });
    expect(after.shopping.find((item) => item.id === bay!.id)).toMatchObject({ dish: null, boughtBy: { id: w.ana.id } });
    const rows = await env.DB.prepare("SELECT id, party_dish_id, deleted_at FROM shopping_item WHERE id IN (?, ?, ?) ORDER BY created_at")
      .bind(chicken!.id, soy!.id, bay!.id)
      .all<{ id: string; party_dish_id: string | null; deleted_at: number | null }>();
    expect(rows.results.map((row) => [row.party_dish_id, row.deleted_at !== null])).toEqual([
      [null, true],
      [null, false],
      [null, false],
    ]);
  });
});

describe("ingredients: a pasted list in one request", () => {
  const path = (ideaId: string) => `/ideas/${ideaId}/ingredients`;

  it("adds every row in the pasted order, with 'already have it' ticked by the sender", async () => {
    const w = await setup();
    const { idea } = await addIdea(w, w.cookies.ana, { name: "Pancit", ingredients: [{ name: "Noodles" }] });
    const res = await call(w, w.cookies.ben, "POST", path(idea.id), {
      items: [{ name: "Pork belly", amount: "1/2 lb" }, { name: "Garlic", amount: " 6 cloves ", have: true }, { name: "Salt and pepper", amount: "to taste" }],
    });
    expect(res.status).toBe(201);
    const items = ingredientsOf((await res.json()) as PartyView, idea.id);
    expect(items.map((item) => [item.name, item.amount, item.addedBy.id, item.boughtBy?.id ?? null])).toEqual([
      ["Noodles", null, w.ana.id, null],
      ["Pork belly", "1/2 lb", w.ben.id, null],
      ["Garlic", "6 cloves", w.ben.id, w.ben.id],
      ["Salt and pepper", "to taste", w.ben.id, null],
    ]);
  });

  it("adds nothing when one row is invalid or the list is empty", async () => {
    const w = await setup();
    const { idea } = await addIdea(w, w.cookies.ana, { name: "Pancit" });
    for (const items of [[{ name: "Garlic" }, { name: "x".repeat(LIMITS.name + 1) }], [{ name: "Garlic" }, { name: "Salt", amount: "x".repeat(LIMITS.amount + 1) }], [{ name: " " }], []]) {
      expect((await call(w, w.cookies.ana, "POST", path(idea.id), { items })).status).toBe(400);
    }
    expect(ingredientsOf(await current(w), idea.id)).toEqual([]);
  });

  it("refuses the whole list when it would pass 40 on the dish or the party's limit", async () => {
    const w = await setup();
    const ingredients = Array.from({ length: LIMITS.ingredientsPerDish - 1 }, (_, i) => ({ name: `Thing ${i}` }));
    const { idea } = await addIdea(w, w.cookies.ana, { name: "Feast", ingredients });
    const full = await call(w, w.cookies.ana, "POST", path(idea.id), { items: [{ name: "Salt" }, { name: "Pepper" }] });
    expect(full.status).toBe(409);
    expect(await full.json()).toEqual({ error: "too_many_ingredients" });
    expect(ingredientsOf(await current(w), idea.id)).toHaveLength(LIMITS.ingredientsPerDish - 1);
    expect((await call(w, w.cookies.ana, "POST", path(idea.id), { items: [{ name: "Salt" }] })).status).toBe(201);

    const { idea: rice } = await addIdea(w, w.cookies.ana, { name: "Rice" });
    const now = Date.now();
    const used = (await current(w)).shopping.length;
    await env.DB.batch(
      Array.from({ length: LIMITS.itemsPerParty - used - 1 }, (_, i) =>
        env.DB.prepare("INSERT INTO shopping_item (id, party_id, name, added_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)").bind(
          `paste-fill-${w.partyId}-${i}`,
          w.partyId,
          `Thing ${i}`,
          w.ana.id,
          now,
          now,
        ),
      ),
    );
    const overfull = await call(w, w.cookies.ana, "POST", path(rice.id), { items: [{ name: "Water" }, { name: "Salt" }] });
    expect(overfull.status).toBe(409);
    expect(await overfull.json()).toEqual({ error: "too_many_items" });
    expect(ingredientsOf(await current(w), rice.id)).toEqual([]);
  });

  it("answers 404 to people who are not guests and for a dish that is not there", async () => {
    const w = await setup();
    const { idea } = await addIdea(w, w.cookies.ana, { name: "Pancit" });
    const [eve] = await addPeople("Eve");
    const outsider = await call(w, await loginAs(eve!), "POST", path(idea.id), { items: [{ name: "Garlic" }] });
    expect(outsider.status).toBe(404);
    expect((await call(w, w.cookies.ana, "POST", path("no-such-dish"), { items: [{ name: "Garlic" }] })).status).toBe(404);
    expect(ingredientsOf(await current(w), idea.id)).toEqual([]);
  });

  it("works after the lock, like adding one item, and is refused once the party is over", async () => {
    const w = await setup();
    const { idea } = await addIdea(w, w.cookies.ana, { name: "Pancit" });
    await setPhase(w.partyId, "locked");
    expect((await call(w, w.cookies.dee, "POST", path(idea.id), { items: [{ name: "Garlic" }] })).status).toBe(201);
    const startsAt = Date.now() - 13 * HOUR;
    await adminJson(`/parties/${w.partyId}`, { method: "PATCH", body: { startsAt, lockAt: startsAt - DAY } });
    const ended = await call(w, w.cookies.ana, "POST", path(idea.id), { items: [{ name: "Salt" }] });
    expect(ended.status).toBe(409);
    expect(await ended.json()).toEqual({ error: "ended" });
  });
});
