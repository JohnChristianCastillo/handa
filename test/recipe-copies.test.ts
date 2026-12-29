// Recipes to and from parties through the real API: always a copy, with the
// party's rules on one side and the recipe rules on the other.

import { env } from "cloudflare:test";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  AddFromRecipeResponse,
  AdminPerson,
  Idea,
  OwnRecipe,
  OwnRecipeResponse,
  ParticipantPartyResponse,
  RecipeResponse,
  SaveDishResponse,
} from "../src/shared/api";
import { canAddRecipeToParty, LIMITS } from "../src/shared/rules";
import { addPeople, adminJson, apiJson, createParty, loginAs, ORIGIN, setPhase, siteRequest, testApp } from "./helpers";

interface Who {
  person: AdminPerson;
  cookie: string;
}

async function someone(name: string, kitchen = true): Promise<Who> {
  const [person] = await addPeople(name);
  if (kitchen) await adminJson(`/people/${person!.id}/kitchen`, { method: "PUT" });
  return { person: person!, cookie: await loginAs(person!) };
}

const partyOf = async (...guests: Who[]) => (await createParty({ guests: guests.map((guest) => guest.person) })).party.id;

const ADOBO = {
  name: "Adobo",
  course: "main",
  url: "https://example.com/adobo",
  body: "Simmer it.",
  ingredients: [{ name: "Chicken", amount: "1.5 kg" }, { name: "Water", amount: "1 cup + 2 tbsp" }, { name: "Bay leaves" }],
};

const newRecipe = async (who: Who, body: unknown = ADOBO) =>
  (await apiJson<OwnRecipeResponse>("/recipes", { method: "POST", cookie: who.cookie, body })).recipe;
const readRecipe = async (who: Who, id: string) => (await apiJson<OwnRecipeResponse>(`/recipes/${id}`, { cookie: who.cookie })).recipe;
const readParty = (who: Who, partyId: string) => apiJson<ParticipantPartyResponse>(`/parties/${partyId}`, { cookie: who.cookie });
const dishRecipe = async (who: Who, partyId: string, ideaId: string) =>
  (await apiJson<RecipeResponse>(`/parties/${partyId}/ideas/${ideaId}/recipe`, { cookie: who.cookie })).recipe;

const send = (who: Who | null, partyId: string, body: unknown) =>
  siteRequest(`/api/parties/${partyId}/ideas/from-recipe`, { method: "POST", cookie: who?.cookie ?? null, body });
const save = (who: Who | null, partyId: string, ideaId: string) =>
  siteRequest(`/api/parties/${partyId}/ideas/${ideaId}/save`, { method: "POST", cookie: who?.cookie ?? null });

async function outcome(res: Response): Promise<string> {
  return res.ok ? String(res.status) : `${res.status} ${(await res.json<{ error: string }>()).error}`;
}

async function added(who: Who, partyId: string, recipe: OwnRecipe, more: object = {}): Promise<AddFromRecipeResponse & { idea: Idea }> {
  const res = await send(who, partyId, { recipeId: recipe.id, scale: "1", ...more });
  expect(res.status).toBe(201);
  const view = await res.json<AddFromRecipeResponse>();
  return { ...view, idea: view.ideas.at(-1)! };
}

const amounts = (view: ParticipantPartyResponse, ideaId: string) =>
  view.shopping.filter((item) => item.dish?.id === ideaId).map(({ name, amount }) => [name, amount]);

async function putPhoto(who: Who, path: string): Promise<void> {
  const jpeg = (size: number) => new File([new Uint8Array(size).fill(1).map((byte, i) => [0xff, 0xd8, 0xff][i] ?? byte)], "p.jpg", { type: "image/jpeg" });
  const form = new FormData();
  form.append("full", jpeg(2000));
  form.append("thumb", jpeg(300));
  const res = await testApp.request(`${ORIGIN}/api${path}/photo`, { method: "PUT", body: form, headers: { Origin: ORIGIN, Cookie: who.cookie } }, env);
  expect(res.status).toBe(200);
}

const files = async (folder: string) => (await env.PHOTOS.list({ prefix: `${folder}/` })).objects.length;

afterEach(() => vi.restoreAllMocks());

describe("a recipe to a party", () => {
  it("makes a normal dish with scaled ingredients, link and text, and no promise to make it", async () => {
    const ana = await someone("Ana");
    const party = await partyOf(ana);
    const { idea, ...view } = await added(ana, party, await newRecipe(ana), { scale: "2" });
    expect(idea).toMatchObject({ name: "Adobo", course: "main", note: null, cooks: [], hasRecipe: true, photoId: null });
    expect(idea.suggestedBy.id).toBe(ana.person.id);
    expect(view.photoFailed).toBe(false);
    expect(amounts(view, idea.id)).toEqual([["Chicken", "3 kg"], ["Water", "2x (1 cup + 2 tbsp)"], ["Bay leaves", null]]);
    expect(view.shopping.every((item) => item.boughtAt === null && item.addedBy.id === ana.person.id)).toBe(true);
    expect(await dishRecipe(ana, party, idea.id)).toMatchObject({ url: ADOBO.url, body: ADOBO.body });
  });

  it("takes the dish with the tick, and has no recipe without link and text", async () => {
    const ana = await someone("Ana");
    const { idea } = await added(ana, await partyOf(ana), await newRecipe(ana, { name: "Rice", course: "side" }), { claim: true });
    expect(idea.cooks.map((cook) => cook.id)).toEqual([ana.person.id]);
    expect(idea.hasRecipe).toBe(false);
  });

  it("neither side changes the other afterwards", async () => {
    const ana = await someone("Ana");
    const party = await partyOf(ana);
    const recipe = await newRecipe(ana);
    await putPhoto(ana, `/recipes/${recipe.id}`);
    const { idea } = await added(ana, party, recipe);

    await apiJson(`/recipes/${recipe.id}`, {
      method: "PATCH",
      cookie: ana.cookie,
      body: { updatedAt: recipe.updatedAt, name: "Other", body: "Other", ingredients: [{ name: "Tofu" }] },
    });
    await apiJson(`/recipes/${recipe.id}/photo`, { method: "DELETE", cookie: ana.cookie });
    const view = await readParty(ana, party);
    expect(view.ideas[0]).toMatchObject({ name: "Adobo", photoId: idea.photoId });
    expect(amounts(view, idea.id)).toHaveLength(3);
    expect((await dishRecipe(ana, party, idea.id))!.body).toBe("Simmer it.");
    expect(await files(party)).toBe(2);

    const before = await readRecipe(ana, recipe.id);
    await apiJson(`/parties/${party}/ideas/${idea.id}/recipe`, { method: "PUT", cookie: ana.cookie, body: { url: null, body: "Party text" } });
    await apiJson(`/parties/${party}/ideas/${idea.id}`, { method: "DELETE", cookie: ana.cookie });
    expect(await readRecipe(ana, recipe.id)).toEqual(before);
  });

  it("follows the party's phases", async () => {
    const ana = await someone("Ana");
    const party = await partyOf(ana);
    const body = { recipeId: (await newRecipe(ana)).id, scale: "1", claim: true };
    await setPhase(party, "locked");
    expect(await outcome(await send(ana, party, body))).toBe("201");
    await setPhase(party, "over");
    expect(await outcome(await send(ana, party, body))).toBe("409 started");
    expect((await readParty(ana, party)).ideas).toHaveLength(1);
  });

  it("takes only my own and shared recipes, only to my own parties, and only with Kitchen", async () => {
    const [ana, ben, guest] = [await someone("Ana"), await someone("Ben"), await someone("Gus", false)];
    const party = await partyOf(ben, guest);
    const body = { recipeId: (await newRecipe(ana)).id, scale: "1" };
    expect(await outcome(await send(ben, party, body))).toBe("404 not_found");
    expect(await outcome(await send(ana, party, body))).toBe("404 not_found");
    await apiJson(`/recipes/${body.recipeId}/shared`, { method: "PUT", cookie: ana.cookie, body: { with: "everyone" } });
    expect(await outcome(await send(ben, party, body))).toBe("201");
    expect(await outcome(await send(guest, party, body))).toBe("404 not_found");
    expect(await outcome(await send(null, party, body))).toBe("401 not_logged_in");
    expect(await outcome(await send(ben, party, { ...body, scale: "4" }))).toBe("400 invalid_input");
    // Someone without Kitchen sees it like any other dish.
    const seen = await readParty(guest, party);
    expect(seen.kitchen).toBe(false);
    expect(seen.ideas).toHaveLength(1);
    expect(await dishRecipe(guest, party, seen.ideas[0]!.id)).toMatchObject({ body: ADOBO.body });
  });

  it("the rule: the owner, or shared with everyone; the same kitchen is not enough", () => {
    const recipe = { ownerId: "ana", ownerHasKitchen: true, sharedWith: "kitchen" } as const;
    const mate = { personId: "ben", hasKitchen: true, sameKitchen: true };
    const other = { ...mate, sameKitchen: false };
    expect(canAddRecipeToParty({ ...other, personId: "ana" }, recipe)).toBeNull();
    expect(canAddRecipeToParty(mate, recipe)).toBe("not_shared");
    expect(canAddRecipeToParty(mate, { ...recipe, sharedWith: "me" })).toBe("not_readable");
    expect(canAddRecipeToParty(other, recipe)).toBe("not_readable");
    expect(canAddRecipeToParty(other, { ...recipe, sharedWith: "everyone" })).toBeNull();
    expect(canAddRecipeToParty({ ...mate, hasKitchen: false }, { ...recipe, sharedWith: "everyone" })).toBe("not_readable");
    expect(canAddRecipeToParty(mate, { ...recipe, sharedWith: "everyone", ownerHasKitchen: false })).toBe("not_readable");
  });

  it("refuses a recipe shared with only my kitchen until it is shared with everyone", async () => {
    const [ana, ben] = [await someone("Ana"), await someone("Ben")];
    await apiJson(`/kitchen/sharing/invites/${ben.person.id}`, { method: "PUT", cookie: ana.cookie });
    await apiJson(`/kitchen/sharing/invited-by/${ana.person.id}`, { method: "PUT", cookie: ben.cookie });
    const party = await partyOf(ana, ben);
    // Both ways: the owner of the kitchen and the one who joined.
    for (const [owner, mate] of [[ana, ben], [ben, ana]] as const) {
      const body = { recipeId: (await newRecipe(owner)).id, scale: "1" };
      await apiJson(`/recipes/${body.recipeId}/shared`, { method: "PUT", cookie: owner.cookie, body: { with: "kitchen" } });
      expect((await readRecipe(mate, body.recipeId)).name).toBe("Adobo");
      const count = (await readParty(mate, party)).ideas.length;
      expect(await outcome(await send(mate, party, body))).toBe("403 not_shared");
      expect((await readParty(mate, party)).ideas).toHaveLength(count);
      expect(await outcome(await send(owner, party, body))).toBe("201");
      await apiJson(`/recipes/${body.recipeId}/shared`, { method: "PUT", cookie: owner.cookie, body: { with: "everyone" } });
      expect(await outcome(await send(mate, party, body))).toBe("201");
    }
  });

  it("keeps the party's limits", async () => {
    const ana = await someone("Ana");
    const party = await partyOf(ana);
    const recipe = await newRecipe(ana);
    const now = Date.now();
    await env.DB.prepare(
      `INSERT INTO shopping_item (id, party_id, name, added_by, created_at, updated_at)
       WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?1) SELECT ?2 || i, ?2, 'Item', ?3, ?4, ?4 FROM n`,
    )
      .bind(LIMITS.itemsPerParty - 2, party, ana.person.id, now)
      .run();
    expect(await outcome(await send(ana, party, { recipeId: recipe.id, scale: "1" }))).toBe("409 too_many_items");
    expect((await readParty(ana, party)).ideas).toHaveLength(0);
  });

  it("never cuts an amount: a long scaled one is kept, can be saved again, and a longer one is refused", async () => {
    const ana = await someone("Ana");
    const party = await partyOf(ana);
    const long = "1 cup + 2 tbsp and a bit more, or 3 cups";
    expect(long).toHaveLength(LIMITS.amount);
    const recipe = await newRecipe(ana, { name: "Soup", course: "starter", ingredients: [{ name: "Water", amount: long }] });
    const { idea, ...view } = await added(ana, party, recipe, { scale: "0.5" });
    const scaled = `1/2x (${long})`;
    expect(amounts(view, idea.id)).toEqual([["Water", scaled]]);

    // Changing only the name of the item, as the form sends it.
    const item = view.shopping[0]!;
    await apiJson(`/parties/${party}/shopping/${item.id}`, { method: "PATCH", cookie: ana.cookie, body: { name: "Tap water", amount: scaled } });

    const { recipeId } = await (await save(ana, party, idea.id)).json<SaveDishResponse>();
    const copy = await readRecipe(ana, recipeId);
    const saved = await apiJson<OwnRecipeResponse>(`/recipes/${recipeId}`, {
      method: "PATCH",
      cookie: ana.cookie,
      body: { updatedAt: copy.updatedAt, name: "Soup again", ingredients: copy.ingredients },
    });
    expect(saved.recipe.ingredients[0]).toMatchObject({ name: "Tap water", amount: scaled });

    const tooLong = `1 cup + 2 tbsp ${"x".repeat(LIMITS.scaledAmount - 15)}`;
    await env.DB.prepare("UPDATE own_recipe_ingredient SET amount = ? WHERE recipe_id = ?").bind(tooLong, recipeId).run();
    expect(await outcome(await send(ana, party, { recipeId, scale: "2" }))).toBe("409 amount_too_long");
    expect(await outcome(await send(ana, party, { recipeId, scale: "1" }))).toBe("201");
  });

  it("copies the photo, and keeps the dish when only that fails", async () => {
    const ana = await someone("Ana");
    const party = await partyOf(ana);
    const recipe = await newRecipe(ana);
    await putPhoto(ana, `/recipes/${recipe.id}`);
    const { idea } = await added(ana, party, recipe);
    expect(idea.photoId).not.toBeNull();
    expect(idea.photoId).not.toBe((await readRecipe(ana, recipe.id)).photoId);
    expect((await siteRequest(`/api/parties/${party}/photos/${idea.photoId}/thumb`, { cookie: ana.cookie })).status).toBe(200);

    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(env.PHOTOS, "put").mockRejectedValue(new Error("down"));
    const second = await added(ana, party, recipe);
    expect(second.photoFailed).toBe(true);
    expect(second.ideas).toHaveLength(2);
    expect(second.ideas.filter((one) => one.photoId === null)).toHaveLength(1);
    expect(await files(party)).toBe(2);
  });
});

describe("a dish to my recipes", () => {
  /** A dish of Gus, who has no Kitchen, with ingredients, a recipe and a photo. */
  async function dish(guest: Who, party: string): Promise<string> {
    const ingredients = [{ name: "Yolks", amount: "10", have: true }, { name: "Milk" }, { name: "Mistake" }];
    const view = await apiJson<ParticipantPartyResponse>(`/parties/${party}/ideas`, {
      method: "POST",
      cookie: guest.cookie,
      body: { name: "Flan", course: "dessert", note: "Cold", ingredients },
    });
    const id = view.ideas[0]!.id;
    const mistake = view.shopping.find((item) => item.name === "Mistake")!;
    await apiJson(`/parties/${party}/shopping/${mistake.id}`, { method: "DELETE", cookie: guest.cookie });
    await apiJson(`/parties/${party}/ideas/${id}/recipe`, { method: "PUT", cookie: guest.cookie, body: { url: "example.com/flan", body: "Steam it." } });
    await putPhoto(guest, `/parties/${party}/ideas/${id}`);
    return id;
  }

  it("copies any dish into a private recipe, also after the party, and changes nothing there", async () => {
    const [ana, guest] = [await someone("Ana"), await someone("Gus", false)];
    const party = await partyOf(ana, guest);
    const id = await dish(guest, party);
    await setPhase(party, "over");
    const before = { ...(await readParty(ana, party)), now: 0 };

    const res = await save(ana, party, id);
    expect(res.status).toBe(201);
    const { recipeId, photoFailed } = await res.json<SaveDishResponse>();
    expect(photoFailed).toBe(false);
    const recipe = await readRecipe(ana, recipeId);
    expect(recipe).toMatchObject({ name: "Flan", course: "dessert", url: "https://example.com/flan", body: "Steam it.", serves: null, sharedWith: "me" });
    expect(recipe.owner.id).toBe(ana.person.id);
    expect(recipe.ingredients.map(({ name, amount }) => [name, amount])).toEqual([["Yolks", "10"], ["Milk", null]]);
    expect(await files(`recipes/${recipeId}`)).toBe(2);
    expect({ ...(await readParty(ana, party)), now: 0 }).toEqual(before);

    // A later change in the party does not reach the recipe.
    await apiJson(`/parties/${party}/ideas/${id}/recipe`, { method: "PUT", cookie: guest.cookie, body: { url: null, body: "Bake it." } });
    await apiJson(`/parties/${party}/ideas/${id}/photo`, { method: "DELETE", cookie: guest.cookie });
    expect(await readRecipe(ana, recipeId)).toEqual(recipe);
  });

  it("only for guests of the party with Kitchen, and only for a dish that is there", async () => {
    const [ana, other, guest] = [await someone("Ana"), await someone("Olga"), await someone("Gus", false)];
    const party = await partyOf(ana, guest);
    const id = await dish(guest, party);
    expect(await outcome(await save(guest, party, id))).toBe("404 not_found");
    expect(await outcome(await save(other, party, id))).toBe("404 not_found");
    expect(await outcome(await save(null, party, id))).toBe("401 not_logged_in");
    expect(await outcome(await save(ana, await partyOf(ana), id))).toBe("404 not_found");
    await apiJson(`/parties/${party}/ideas/${id}`, { method: "DELETE", cookie: guest.cookie });
    expect(await outcome(await save(ana, party, id))).toBe("404 not_found");
  });

  it("counts for the recipe limit, and leaves no photo behind when refused", async () => {
    const [ana, guest] = [await someone("Ana"), await someone("Gus", false)];
    const party = await partyOf(ana, guest);
    const id = await dish(guest, party);
    await adminJson(`/people/${ana.person.id}/kitchen/limit`, { method: "PUT", body: { recipeLimit: 1 } });
    await newRecipe(ana);
    const put = vi.spyOn(env.PHOTOS, "put");
    expect(await outcome(await save(ana, party, id))).toBe("409 recipe_limit");
    expect(put).not.toHaveBeenCalled();
  });

  it("keeps the recipe when only the photo fails", async () => {
    const [ana, guest] = [await someone("Ana"), await someone("Gus", false)];
    const party = await partyOf(ana, guest);
    const id = await dish(guest, party);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(env.PHOTOS, "get").mockRejectedValue(new Error("down"));
    const { recipeId, photoFailed } = await (await save(ana, party, id)).json<SaveDishResponse>();
    expect(photoFailed).toBe(true);
    expect((await readRecipe(ana, recipeId)).photoId).toBeNull();
  });
});
