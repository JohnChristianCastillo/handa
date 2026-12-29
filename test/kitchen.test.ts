// The kitchen through the real API: recipes on the list, meals, hand-added
// items, ticks, what is usually at home, and who can reach any of it.

import { env } from "cloudflare:test";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  AdminPerson,
  KitchenGotResponse,
  KitchenMark,
  KitchenMeal,
  KitchenResponse,
  OwnRecipe,
  OwnRecipeResponse,
} from "../src/shared/api";
import { brusselsParts, isDay } from "../src/shared/dates";
import { LIMITS, type RecipeLevel } from "../src/shared/rules";
import { kitchenOf } from "../src/worker/store/meals";
import { saveRecipe } from "../src/worker/store/ownRecipes";
import { addPeople, adminJson, apiJson, DAY, loginAs, ORIGIN, siteRequest, testApp } from "./helpers";

interface Cook {
  person: AdminPerson;
  cookie: string;
}

async function cook(name: string): Promise<Cook> {
  const [person] = await addPeople(name);
  await adminJson(`/people/${person!.id}/kitchen`, { method: "PUT" });
  return { person: person!, cookie: await loginAs(person!) };
}

const ADOBO = { name: "Adobo", course: "main", ingredients: [{ name: "Onions", amount: "2" }, { name: "Soy sauce", amount: "100 ml" }] };

async function addRecipe(who: Cook, body: unknown = ADOBO): Promise<OwnRecipe> {
  return (await apiJson<OwnRecipeResponse>("/recipes", { method: "POST", cookie: who.cookie, body })).recipe;
}

const view = (who: Cook) => apiJson<KitchenResponse>("/kitchen", { cookie: who.cookie });
const write = (who: Cook, method: string, path: string, body?: unknown) =>
  apiJson<KitchenResponse>(`/kitchen${path}`, { method, cookie: who.cookie, body });
const got = (who: Cook, marks: KitchenMark[]) =>
  apiJson<KitchenGotResponse>("/kitchen/got", { method: "PUT", cookie: who.cookie, body: { marks } });

/** The answer to a request that must fail: "409 already_on_list". */
async function refused(who: Cook | null, method: string, path: string, body?: unknown): Promise<string> {
  const res = await siteRequest(`/api/kitchen${path}`, { method, cookie: who?.cookie, body });
  return `${res.status} ${(await res.json<{ error: string }>()).error}`;
}

/** A recipe on the list, as its meal. */
async function tick(who: Cook, recipe: OwnRecipe): Promise<KitchenMeal> {
  return (await write(who, "PUT", `/recipes/${recipe.id}`)).meals.find((meal) => meal.recipeId === recipe.id && meal.day === null)!;
}

const day = (offset: number) => brusselsParts(Date.now() + offset * DAY).date;

/** Fills a kitchen straight in the database: the API would hit the write rate limit. */
async function fillMeals(kitchenId: string, count: number, on: string | null, recipeIds: string[] = []): Promise<void> {
  await env.DB.batch(
    Array.from({ length: count }, (_, i) =>
      env.DB.prepare(
        "INSERT INTO meal (id, kitchen_id, recipe_id, name, day, added_by, created_at, updated_at) VALUES (?, ?, ?, 'Leftovers', ?, 'x', 1, 1)",
      ).bind(crypto.randomUUID(), kitchenId, recipeIds[i % recipeIds.length] ?? null, on),
    ),
  );
}

afterEach(() => vi.useRealTimers());

describe("access", () => {
  it("needs a login, then Kitchen", async () => {
    expect(await refused(null, "GET", "")).toBe("401 not_logged_in");
    const [person] = await addPeople("Nora");
    const without = { person: person!, cookie: await loginAs(person!) };
    for (const [method, path] of [["GET", ""], ["PUT", "/recipes/x"], ["PATCH", "/meals/x"], ["POST", "/items"], ["PUT", "/got"], ["PUT", "/pantry"]] as const) {
      expect(await refused(without, method, path)).toBe("404 not_found");
    }
  });

  it("makes one kitchen per person, also for requests at the same moment", async () => {
    const ana = await cook("Ana");
    const ids = await Promise.all(Array.from({ length: 5 }, () => kitchenOf(env.DB, ana.person.id, Date.now())));
    expect(new Set(ids).size).toBe(1);
    const count = await env.DB.prepare("SELECT COUNT(*) AS n FROM kitchen WHERE owner_id = ?").bind(ana.person.id).first("n");
    expect(count).toBe(1);
    expect(await view(ana)).toMatchObject({ kitchen: true, today: day(0), meals: [], items: [], pantry: [], people: [{ id: ana.person.id }] });
  });
});

describe("recipes on the list", () => {
  it("ticking puts it there once, also after a double tap; unticking takes it off", async () => {
    const ana = await cook("Ana");
    const recipe = await addRecipe(ana);
    await Promise.all([write(ana, "PUT", `/recipes/${recipe.id}`), write(ana, "PUT", `/recipes/${recipe.id}`)]);
    const { meals } = await view(ana);
    expect(meals).toHaveLength(1);
    expect(meals[0]).toMatchObject({ name: "Adobo", recipeId: recipe.id, scale: "1", day: null, title: null, addedBy: { id: ana.person.id } });
    expect(meals[0]!.ingredients.map(({ name, amount, gotBy }) => [name, amount, gotBy])).toEqual([["Onions", "2", null], ["Soy sauce", "100 ml", null]]);
    expect((await write(ana, "DELETE", `/recipes/${recipe.id}`)).meals).toEqual([]);
    expect((await write(ana, "DELETE", `/recipes/${recipe.id}`)).meals).toEqual([]);
    expect(await tick(ana, recipe)).toBeDefined();
  });

  it("follows the recipe when it is edited, and ticks survive that", async () => {
    const ana = await cook("Ana");
    const recipe = await addRecipe(ana);
    const meal = await tick(ana, recipe);
    const [onions, soy] = recipe.ingredients;
    await got(ana, [{ mealId: meal.id, ingredientId: onions!.id, got: true }, { mealId: meal.id, ingredientId: soy!.id, got: true }]);
    await apiJson(`/recipes/${recipe.id}`, {
      method: "PATCH",
      cookie: ana.cookie,
      body: { updatedAt: recipe.updatedAt, ingredients: [{ name: "Vinegar" }, { id: onions!.id, name: "Red onions", amount: "3" }] },
    });
    const after = (await view(ana)).meals[0]!.ingredients;
    expect(after.map(({ name, amount, gotBy }) => [name, amount, gotBy?.id])).toEqual([
      ["Vinegar", null, undefined],
      ["Red onions", "3", ana.person.id],
    ]);
  });

  describe("renaming a recipe", () => {
    const rename = (who: Cook, recipe: OwnRecipe, name: string) =>
      siteRequest(`/api/recipes/${recipe.id}`, { method: "PATCH", cookie: who.cookie, body: { updatedAt: recipe.updatedAt, name } });
    const nameOf = (meal: KitchenMeal) => env.DB.prepare("SELECT name FROM meal WHERE id = ?").bind(meal.id).first("name");

    it("renames its open meals, but not a done one or one with its own name", async () => {
      const ana = await cook("Ana");
      const recipe = await addRecipe(ana);
      const other = await tick(ana, await addRecipe(ana));
      const done = await tick(ana, recipe);
      await write(ana, "PUT", `/meals/${done.id}/done`);
      const removed = await tick(ana, recipe);
      await write(ana, "DELETE", `/meals/${removed.id}`);
      const named = await tick(ana, recipe);
      await write(ana, "PATCH", `/meals/${named.id}`, { day: day(1), name: "Birthday adobo" });
      const planned = await tick(ana, recipe);
      await write(ana, "PATCH", `/meals/${planned.id}`, { day: day(2) });
      const listed = await tick(ana, recipe);
      expect((await rename(ana, recipe, "Chicken adobo")).status).toBe(200);
      expect(await Promise.all([listed, planned, named, done, removed, other].map(nameOf))).toEqual([
        "Chicken adobo", "Chicken adobo", "Birthday adobo", "Adobo", "Adobo", "Adobo",
      ]);
    });

    it("changes nothing when the save is stale", async () => {
      const ana = await cook("Ana");
      const recipe = await addRecipe(ana);
      const meal = await tick(ana, recipe);
      // Past the route's own check, so the one in the batch is what refuses.
      const fields = { name: "Stale", course: recipe.course, url: null, body: null, serves: null };
      expect(await saveRecipe(env.DB, recipe.id, recipe.updatedAt - 1, fields, null, Date.now())).toBe(false);
      expect((await rename(ana, { ...recipe, updatedAt: recipe.updatedAt - 1 }, "Stale")).status).toBe(409);
      expect((await view(ana)).meals).toMatchObject([{ id: meal.id, name: "Adobo", updatedAt: meal.updatedAt }]);
    });

    it("does not tell the new name to a kitchen that can no longer read it", async () => {
      const [ana, ben, cas] = [await cook("Ana"), await cook("Ben"), await cook("Cas")];
      const recipe = await addRecipe(ana);
      const shared = (level: RecipeLevel) => apiJson(`/recipes/${recipe.id}/shared`, { method: "PUT", cookie: ana.cookie, body: { with: level } });
      await shared("everyone");
      const [mine, bens] = [await tick(ana, recipe), await tick(ben, recipe)];
      await shared("me");
      expect((await rename(ana, recipe, "Secret adobo")).status).toBe(200);
      expect([await nameOf(mine), await nameOf(bens)]).toEqual(["Secret adobo", "Adobo"]);
      // While it is shared, another kitchen follows too.
      await shared("everyone");
      const followed = await tick(cas, recipe);
      const { updatedAt } = (await apiJson<OwnRecipeResponse>(`/recipes/${recipe.id}`, { cookie: ana.cookie })).recipe;
      await rename(ana, { ...recipe, updatedAt }, "Party adobo");
      expect(await nameOf(followed)).toBe("Party adobo");
    });
  });

  it("only takes a recipe this kitchen can read", async () => {
    const [ana, ben] = [await cook("Ana"), await cook("Ben")];
    const recipe = await addRecipe(ana);
    expect(await refused(ben, "PUT", `/recipes/${recipe.id}`)).toBe("404 not_found");
    expect(await refused(ben, "PUT", "/recipes/nothing")).toBe("404 not_found");
    await apiJson(`/recipes/${recipe.id}/shared`, { method: "PUT", cookie: ana.cookie, body: { with: "everyone" } });
    expect((await tick(ben, recipe)).ingredients).toHaveLength(2);
  });

  it("keeps the name but not the recipe once it can no longer be read", async () => {
    const [ana, ben] = [await cook("Ana"), await cook("Ben")];
    const plain = { name: "Adobo", recipeId: null, ingredients: [] };
    const recipe = await addRecipe(ana);
    await apiJson(`/recipes/${recipe.id}/shared`, { method: "PUT", cookie: ana.cookie, body: { with: "everyone" } });
    const meal = await tick(ben, recipe);

    // No longer shared.
    await apiJson(`/recipes/${recipe.id}/shared`, { method: "PUT", cookie: ana.cookie, body: { with: "me" } });
    expect((await view(ben)).meals).toMatchObject([plain]);
    const mark = { mealId: meal.id, ingredientId: recipe.ingredients[0]!.id, got: true };
    expect((await got(ben, [mark])).skipped).toEqual([mark]);

    // The owner lost Kitchen.
    await apiJson(`/recipes/${recipe.id}/shared`, { method: "PUT", cookie: ana.cookie, body: { with: "everyone" } });
    expect((await view(ben)).meals).toMatchObject([{ recipeId: recipe.id }]);
    await adminJson(`/people/${ana.person.id}/kitchen`, { method: "DELETE" });
    expect((await view(ben)).meals).toMatchObject([plain]);

    // Deleted.
    await adminJson(`/people/${ana.person.id}/kitchen`, { method: "PUT" });
    await tick(ana, recipe);
    await siteRequest(`/api/recipes/${recipe.id}`, { method: "DELETE", cookie: ana.cookie });
    expect((await view(ben)).meals).toMatchObject([plain]);
    expect((await view(ana)).meals).toMatchObject([plain]);
  });
});

describe("meals", () => {
  it("changes scale, name, day and title, and only what is sent", async () => {
    const ana = await cook("Ana");
    const meal = await tick(ana, await addRecipe(ana));
    await write(ana, "PATCH", `/meals/${meal.id}`, { scale: "0.5", title: " Lunch " });
    const { meals } = await write(ana, "PATCH", `/meals/${meal.id}`, { name: "Adobo for two", day: day(2) });
    expect(meals).toMatchObject([{ name: "Adobo for two", scale: "0.5", title: "Lunch", day: day(2) }]);
    expect((await write(ana, "PATCH", `/meals/${meal.id}`, { title: "", day: null })).meals).toMatchObject([{ title: null, day: null }]);
  });

  it("refuses values that do not exist", async () => {
    const ana = await cook("Ana");
    const meal = await tick(ana, await addRecipe(ana));
    for (const body of [{}, { scale: "4" }, { scale: 2 }, { day: "2027-02-29" }, { day: "tomorrow" }, { name: " " }, { title: "x".repeat(31) }, { recipeId: "x" }]) {
      expect(await refused(ana, "PATCH", `/meals/${meal.id}`, body)).toBe("400 invalid_input");
    }
    expect([isDay("2028-02-29"), isDay("2027-13-01"), isDay("2027-1-1")]).toEqual([true, false, false]);
  });

  it("can be on a day and on the list, but not on the list twice", async () => {
    const ana = await cook("Ana");
    const recipe = await addRecipe(ana);
    const planned = await tick(ana, recipe);
    await write(ana, "PATCH", `/meals/${planned.id}`, { day: day(1) });
    const listed = await tick(ana, recipe);
    expect(listed.id).not.toBe(planned.id);
    expect(await refused(ana, "PATCH", `/meals/${planned.id}`, { day: null })).toBe("409 already_on_list");
    // Unticking leaves the planned one alone.
    expect((await write(ana, "DELETE", `/recipes/${recipe.id}`)).meals.map((meal) => meal.id)).toEqual([planned.id]);
    expect((await write(ana, "PATCH", `/meals/${planned.id}`, { day: null })).meals).toMatchObject([{ id: planned.id, day: null }]);
  });

  it("shows meals from today on, with today as it is in Brussels", async () => {
    const ana = await cook("Ana");
    const meal = await tick(ana, await addRecipe(ana));
    await write(ana, "PATCH", `/meals/${meal.id}`, { day: day(0) });
    expect((await view(ana)).meals).toHaveLength(1);
    expect((await write(ana, "PATCH", `/meals/${meal.id}`, { day: day(-1) })).meals).toEqual([]);
    // Moving it back still works.
    expect((await write(ana, "PATCH", `/meals/${meal.id}`, { day: day(0) })).meals).toHaveLength(1);

    const midnight = Date.parse(`${day(1)}T00:00:00Z`);
    // Brussels is one or two hours ahead of UTC, so its new day starts before midnight UTC.
    vi.useFakeTimers({ now: midnight - 30 * 60_000, toFake: ["Date"] });
    expect(await view(ana)).toMatchObject({ today: brusselsParts(midnight).date, meals: [] });
  });

  it("done takes it off the list and keeps it on its day, or on today", async () => {
    const ana = await cook("Ana");
    const recipe = await addRecipe(ana);
    const planned = await tick(ana, recipe);
    await write(ana, "PATCH", `/meals/${planned.id}`, { day: day(3) });
    const listed = await tick(ana, recipe);
    await write(ana, "PUT", `/meals/${planned.id}/done`);
    expect((await write(ana, "PUT", `/meals/${listed.id}/done`)).meals).toEqual([]);
    const rows = async () =>
      (await env.DB.prepare("SELECT id, day, done_at FROM meal WHERE id IN (?, ?) ORDER BY day").bind(planned.id, listed.id).all()).results;
    const before = await rows();
    expect(before).toMatchObject([{ id: listed.id, day: day(0) }, { id: planned.id, day: day(3) }]);
    // Again changes nothing, and the recipe can go on the list again.
    await write(ana, "PUT", `/meals/${listed.id}/done`);
    expect(await rows()).toEqual(before);
    expect(await refused(ana, "PATCH", `/meals/${listed.id}`, { scale: "2" })).toBe("404 not_found");
    expect((await tick(ana, recipe)).id).not.toBe(listed.id);
  });

  it("removes a meal once", async () => {
    const ana = await cook("Ana");
    const meal = await tick(ana, await addRecipe(ana));
    expect((await write(ana, "DELETE", `/meals/${meal.id}`)).meals).toEqual([]);
    expect(await refused(ana, "DELETE", `/meals/${meal.id}`)).toBe("404 not_found");
    expect(await refused(ana, "PUT", `/meals/${meal.id}/done`)).toBe("404 not_found");
  });

  it("holds 100 open meals; past ones do not count", async () => {
    const ana = await cook("Ana");
    const kitchen = (await kitchenOf(env.DB, ana.person.id, 1))!;
    const [first, second] = [await addRecipe(ana), await addRecipe(ana)];
    await fillMeals(kitchen, 5, day(-3));
    await fillMeals(kitchen, LIMITS.mealsPerKitchen - 1, day(1));
    const meal = await tick(ana, first);
    expect(await refused(ana, "PUT", `/recipes/${second.id}`)).toBe("409 too_many_meals");
    // Already there is fine, and so is changing one that counts already.
    await tick(ana, first);
    await write(ana, "PATCH", `/meals/${meal.id}`, { day: day(5) });
    // A meal from the past cannot come back while it is full.
    const past = await env.DB.prepare("SELECT id FROM meal WHERE kitchen_id = ? AND day = ?").bind(kitchen, day(-3)).first<string>("id");
    expect(await refused(ana, "PATCH", `/meals/${past}`, { day: day(0) })).toBe("409 too_many_meals");
    expect(await refused(ana, "PATCH", `/meals/${past}`, { day: null })).toBe("409 too_many_meals");
    await write(ana, "PATCH", `/meals/${past}`, { name: "Pancit" });
    await write(ana, "DELETE", `/meals/${meal.id}`);
    expect((await write(ana, "PATCH", `/meals/${past}`, { day: day(0) })).meals).toHaveLength(LIMITS.mealsPerKitchen);
  });
});

describe("hand-added items", () => {
  it("adds, edits, deletes and clears what is there", async () => {
    const ana = await cook("Ana");
    await write(ana, "POST", "/items", { name: "Milk", amount: "1 l" });
    await write(ana, "POST", "/items", { name: "Soap" });
    const { items } = await write(ana, "POST", "/items", { name: "Bread" });
    expect(items.map(({ name, amount }) => [name, amount]).sort()).toEqual([["Bread", null], ["Milk", "1 l"], ["Soap", null]]);
    const id = (name: string) => items.find((item) => item.name === name)!.id;
    expect((await write(ana, "PATCH", `/items/${id("Milk")}`, { name: "Oat milk" })).items.find((item) => item.id === id("Milk"))).toMatchObject({ name: "Oat milk", amount: "1 l" });
    expect((await write(ana, "PATCH", `/items/${id("Milk")}`, { amount: "" })).items.find((item) => item.id === id("Milk"))).toMatchObject({ name: "Oat milk", amount: null });
    await write(ana, "DELETE", `/items/${id("Soap")}`);
    expect(await refused(ana, "DELETE", `/items/${id("Soap")}`)).toBe("404 not_found");
    expect(await refused(ana, "PATCH", `/items/${id("Soap")}`, { name: "x" })).toBe("404 not_found");
    await got(ana, [{ itemId: id("Milk"), got: true }]);
    expect((await write(ana, "DELETE", "/items/got")).items.map((item) => item.name)).toEqual(["Bread"]);
  });

  it("holds 300", async () => {
    const ana = await cook("Ana");
    const kitchen = (await kitchenOf(env.DB, ana.person.id, 1))!;
    await env.DB.prepare(
      `WITH RECURSIVE n (i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?2)
       INSERT INTO kitchen_item (id, kitchen_id, name, added_by, created_at, updated_at) SELECT ?1 || i, ?1, 'Milk', 'x', 1, 1 FROM n`,
    )
      .bind(kitchen, LIMITS.itemsPerKitchen - 1)
      .run();
    await write(ana, "POST", "/items", { name: "Last" });
    expect(await refused(ana, "POST", "/items", { name: "Too many" })).toBe("409 too_many_items");
  });
});

describe("ticks", () => {
  it("say how it should be: repeating them changes nothing", async () => {
    const ana = await cook("Ana");
    const recipe = await addRecipe(ana);
    const meal = await tick(ana, recipe);
    const item = (await write(ana, "POST", "/items", { name: "Milk" })).items[0]!;
    const marks = (value: boolean): KitchenMark[] => [
      { mealId: meal.id, ingredientId: recipe.ingredients[0]!.id, got: value },
      { itemId: item.id, got: value },
    ];
    const first = await got(ana, marks(true));
    expect(first.skipped).toEqual([]);
    expect(first.meals[0]!.ingredients.map((row) => row.gotBy?.id)).toEqual([ana.person.id, undefined]);
    expect(first.items[0]!.gotBy).toMatchObject({ id: ana.person.id });
    const again = await got(ana, marks(true));
    expect([again.meals, again.items]).toEqual([first.meals, first.items]);
    for (let i = 0; i < 2; i++) {
      const off = await got(ana, marks(false));
      expect([off.meals[0]!.ingredients[0]!.gotAt, off.items[0]!.gotAt, off.skipped]).toEqual([null, null, []]);
    }
  });

  it("belong to one meal, and the last of two in one request counts", async () => {
    const ana = await cook("Ana");
    const recipe = await addRecipe(ana);
    const planned = await tick(ana, recipe);
    await write(ana, "PATCH", `/meals/${planned.id}`, { day: day(1) });
    const listed = await tick(ana, recipe);
    const mark = { mealId: planned.id, ingredientId: recipe.ingredients[0]!.id };
    const both = { mealId: planned.id, ingredientId: recipe.ingredients[1]!.id };
    const { meals } = await got(ana, [{ ...mark, got: false }, { ...both, got: true }, { ...mark, got: true }, { ...both, got: false }]);
    const ticked = (id: string) => meals.find((meal) => meal.id === id)!.ingredients.map((row) => row.gotBy !== null);
    expect([ticked(planned.id), ticked(listed.id)]).toEqual([[true, false], [false, false]]);
  });

  it("skips what is not there and still does the rest", async () => {
    const ana = await cook("Ana");
    const [recipe, other] = [await addRecipe(ana), await addRecipe(ana)];
    const [meal, gone] = [await tick(ana, recipe), await tick(ana, other)];
    await write(ana, "DELETE", `/meals/${gone.id}`);
    const bad: KitchenMark[] = [
      { itemId: "nothing", got: true },
      { mealId: gone.id, ingredientId: other.ingredients[0]!.id, got: true },
      // An ingredient of another recipe.
      { mealId: meal.id, ingredientId: other.ingredients[0]!.id, got: false },
    ];
    const good = { mealId: meal.id, ingredientId: recipe.ingredients[0]!.id, got: true };
    const answer = await got(ana, [bad[0]!, good, bad[1]!, bad[2]!]);
    expect(answer.skipped).toEqual(bad);
    expect(answer.meals[0]!.ingredients[0]!.gotBy).not.toBeNull();
    expect((await got(ana, [])).skipped).toEqual([]);
  });

  it("takes 500 at once and no more", async () => {
    const ana = await cook("Ana");
    const many = (count: number) => Array.from({ length: count }, (_, i): KitchenMark => ({ itemId: `none-${i}`, got: true }));
    expect((await got(ana, many(LIMITS.marksPerRequest))).skipped).toHaveLength(LIMITS.marksPerRequest);
    expect(await refused(ana, "PUT", "/got", { marks: many(LIMITS.marksPerRequest + 1) })).toBe("400 invalid_input");
    expect(await refused(ana, "PUT", "/got", { marks: [{ mealId: "x", got: true }] })).toBe("400 invalid_input");
  });
});

describe("usually at home", () => {
  it("is remembered once per name, however it is written", async () => {
    const ana = await cook("Ana");
    await write(ana, "PUT", "/pantry", { name: " Soy  Sauce", atHome: true });
    expect((await write(ana, "PUT", "/pantry", { name: "soy sauce", atHome: true })).pantry).toEqual(["soy sauce"]);
    expect((await write(ana, "PUT", "/pantry", { name: "SOY SAUCE", atHome: false })).pantry).toEqual([]);
  });
});

describe("another kitchen", () => {
  it("cannot be read or changed by guessing ids", async () => {
    const [ana, ben] = [await cook("Ana"), await cook("Ben")];
    const recipe = await addRecipe(ana);
    await apiJson(`/recipes/${recipe.id}/shared`, { method: "PUT", cookie: ana.cookie, body: { with: "everyone" } });
    const meal = await tick(ana, recipe);
    const item = (await write(ana, "POST", "/items", { name: "Milk" })).items[0]!;
    await write(ana, "PUT", "/pantry", { name: "Salt", atHome: true });
    const ingredientId = recipe.ingredients[0]!.id;
    await got(ana, [{ mealId: meal.id, ingredientId, got: true }, { itemId: item.id, got: true }]);
    const before = await view(ana);

    expect(await refused(ben, "PATCH", `/meals/${meal.id}`, { scale: "3" })).toBe("404 not_found");
    expect(await refused(ben, "PUT", `/meals/${meal.id}/done`)).toBe("404 not_found");
    expect(await refused(ben, "DELETE", `/meals/${meal.id}`)).toBe("404 not_found");
    expect(await refused(ben, "PATCH", `/items/${item.id}`, { name: "x" })).toBe("404 not_found");
    expect(await refused(ben, "DELETE", `/items/${item.id}`)).toBe("404 not_found");
    const marks: KitchenMark[] = [{ mealId: meal.id, ingredientId, got: false }, { itemId: item.id, got: false }];
    expect((await got(ben, marks)).skipped).toEqual(marks);
    await write(ben, "DELETE", `/recipes/${recipe.id}`);
    await write(ben, "DELETE", "/items/got");
    await write(ben, "PUT", "/pantry", { name: "Salt", atHome: false });

    expect(await view(ben)).toMatchObject({ meals: [], items: [], pantry: [], people: [{ id: ben.person.id }] });
    expect(await view(ana)).toEqual(before);
  });
});

describe("queries", () => {
  /** How many statements GET /api/kitchen sends to both databases. */
  async function countQueries(who: Cook): Promise<number> {
    let count = 0;
    const counted = (db: D1Database): D1Database =>
      new Proxy(db, {
        get(target, key) {
          if (key === "prepare") {
            return (sql: string) => {
              count++;
              return target.prepare(sql);
            };
          }
          const value: unknown = Reflect.get(target, key, target);
          return typeof value === "function" ? (value.bind(target) as unknown) : value;
        },
      });
    const res = await testApp.request(
      `${ORIGIN}/api/kitchen`,
      { headers: { Cookie: who.cookie } },
      { ...env, DB: counted(env.DB), PEOPLE: counted(env.PEOPLE) },
    );
    expect(res.status).toBe(200);
    return count;
  }

  it("are as many for 30 meals as for one", async () => {
    const ana = await cook("Ana");
    const recipes = [await addRecipe(ana), await addRecipe(ana), await addRecipe(ana)];
    await tick(ana, recipes[0]!);
    const one = await countQueries(ana);
    await fillMeals((await kitchenOf(env.DB, ana.person.id, 1))!, 29, day(1), recipes.map((recipe) => recipe.id));
    const { meals } = await view(ana);
    expect(meals).toHaveLength(30);
    expect(meals.every((meal) => meal.ingredients.length === 2)).toBe(true);
    expect(await countQueries(ana)).toBe(one);
    expect(one).toBeLessThan(20);
  });
});
