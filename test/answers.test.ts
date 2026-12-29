import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { KitchenResponse, OwnRecipeResponse, OwnRecipesResponse } from "../src/shared/api";
import { changeAnswer, forgetAnswers, keepAnswer, keptAnswer, MOST_KEPT } from "../src/client/lib/answers";
import { KitchenStore, type Send } from "../src/client/lib/kitchenStore";
import { Loader } from "../src/client/lib/loader";
import { withoutRecipe, withSaved } from "../src/client/lib/recipes";
import { addPeople, adminJson, apiJson, loginAs, siteRequest } from "./helpers";

const ana = { id: "ana", name: "Ana" };
const ben = { id: "ben", name: "Ben" };

class Refusal extends Error {
  constructor(readonly status: number) {
    super(String(status));
  }
}

/** Lets everything that is already answered arrive. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

/** Requests that wait until the test answers them. */
function requests() {
  const open: { path: string; answer: (data: unknown) => void; refuse: (status: number) => void }[] = [];
  const get = <T>(path: string) =>
    new Promise<T>((resolve, reject) => open.push({ path, answer: (data) => resolve(data as T), refuse: (status) => reject(new Refusal(status)) }));
  return { open, get };
}

const stops: (() => void)[] = [];
function openPage<T>(path: string, get: (path: string) => Promise<T>, fresh = false) {
  const page = new Loader<T>(path, get, fresh);
  const stop = page.start();
  stops.push(stop);
  return { page, stop };
}

beforeEach(forgetAnswers);
afterEach(() => {
  for (const stop of stops.splice(0)) stop();
  vi.restoreAllMocks();
});

describe("kept answers", () => {
  it("show at once, and are asked again all the same", async () => {
    const { open, get } = requests();
    const first = openPage("/api/me", get);
    expect(first.page.getState()).toEqual({ status: "loading" });
    open[0]!.answer({ me: ana, dishes: 1 });
    await settle();
    first.stop();

    const second = openPage("/api/me", get).page;
    expect(second.getState()).toEqual({ status: "ready", data: { me: ana, dishes: 1 } });
    expect(open).toHaveLength(2);
    open[1]!.answer({ me: ana, dishes: 2 });
    await settle();
    expect(second.getState()).toEqual({ status: "ready", data: { me: ana, dishes: 2 } });
  });

  it("wait for the new answer where a form starts from it", () => {
    keepAnswer("/api/recipe", { recipe: "old" });
    expect(openPage("/api/recipe", requests().get, true).page.getState().status).toBe("loading");
  });

  it("follow a write, also when its page was left meanwhile", async () => {
    const { open, get } = requests();
    const { page, stop } = openPage("/api/parties/p", get);
    page.set({ me: ana, dishes: 3 });
    // Asked before the write, so older than its answer.
    open[0]!.answer({ me: ana, dishes: 2 });
    await settle();
    expect(keptAnswer("/api/parties/p")).toEqual({ me: ana, dishes: 3 });
    stop();
    page.set({ me: ana, dishes: 4 });
    expect(keptAnswer("/api/parties/p")).toEqual({ me: ana, dishes: 4 });
  });

  it.each([401, 403, 404])("go when the refresh says %i", async (status) => {
    keepAnswer("/api/recipes/r", { me: ana });
    const { open, get } = requests();
    const { page } = openPage("/api/recipes/r", get);
    expect(page.getState().status).toBe("ready");
    open[0]!.refuse(status);
    await settle();
    expect(page.getState()).toMatchObject({ status: "error", error: { status } });
    expect(keptAnswer("/api/recipes/r")).toBeUndefined();
  });

  it.each([0, 429, 500])("stay when the refresh fails for another reason (%i)", async (status) => {
    keepAnswer("/api/recipes/r", { me: ana });
    const { open, get } = requests();
    const { page } = openPage("/api/recipes/r", get);
    open[0]!.refuse(status);
    await settle();
    expect(page.getState().status).toBe("ready");
    expect(keptAnswer("/api/recipes/r")).toEqual({ me: ana });
  });

  it("all go on logout, and what the open page still had asked is not kept", async () => {
    const { open, get } = requests();
    keepAnswer("/api/kitchen/calendar", { meals: [] });
    const { page, stop } = openPage("/api/me", get);
    page.set({ me: ana });
    const asked = open.length;
    forgetAnswers();
    expect(page.getState()).toEqual({ status: "loading" });
    expect(keptAnswer("/api/kitchen/calendar")).toBeUndefined();
    // The open page asks again, once. Its "not logged in" does not start that over.
    expect(open).toHaveLength(asked + 1);
    forgetAnswers();
    expect(open).toHaveLength(asked + 1);
    open[0]!.answer({ me: ana });
    await settle();
    expect(keptAnswer("/api/me")).toBeUndefined();
    stop();

    // A write that was still being saved.
    const left = openPage("/api/parties/p", get);
    left.page.set({ me: ana });
    left.stop();
    forgetAnswers();
    left.page.set({ me: ana });
    expect(keptAnswer("/api/parties/p")).toBeUndefined();
  });

  it("all go when an answer names someone else, and open pages ask again", async () => {
    const { open, get } = requests();
    keepAnswer("/api/me", { me: ana });
    keepAnswer("/api/kitchen/calendar", { meals: ["Ana's"] });
    const { page } = openPage("/api/kitchen/calendar", get);
    expect(page.getState().status).toBe("ready");
    keepAnswer("/api/recipes", { me: ben });
    expect(page.getState().status).toBe("loading");
    expect(open).toHaveLength(2);
    expect(keptAnswer("/api/me")).toBeUndefined();
    expect(keptAnswer("/api/recipes")).toEqual({ me: ben });
    open[1]!.answer({ meals: ["Ben's"] });
    await settle();
    expect(page.getState()).toEqual({ status: "ready", data: { meals: ["Ben's"] } });
  });

  it("are at most 40, without the one not used for the longest time", () => {
    for (let i = 0; i < MOST_KEPT; i++) keepAnswer(`/api/${i}`, i);
    keptAnswer("/api/0");
    keepAnswer("/api/new", "new");
    expect(MOST_KEPT).toBe(40);
    expect([keptAnswer("/api/0"), keptAnswer("/api/1"), keptAnswer("/api/2")]).toEqual([0, undefined, 2]);
  });

  it("have a clock that ran on, so a party that has locked since is not shown as open", () => {
    const start = Date.now();
    keepAnswer("/api/parties/p", { now: 1000 });
    vi.spyOn(Date, "now").mockReturnValue(start + 60_000);
    expect(keptAnswer<{ now: number }>("/api/parties/p")!.now).toBeGreaterThanOrEqual(60_000);
  });
});

describe("a recipe set back to Only me", () => {
  it("is gone for others after the refresh, with its photo and in the list", async () => {
    const [owner, other] = await addPeople("Ana", "Ben");
    for (const person of [owner!, other!]) await adminJson(`/people/${person.id}/kitchen`, { method: "PUT" });
    const cookie = await loginAs(owner!);
    const otherCookie = await loginAs(other!);
    const { recipe } = await apiJson<OwnRecipeResponse>("/recipes", { method: "POST", cookie, body: { name: "Flan", course: "dessert" } });
    const share = (level: string) => apiJson(`/recipes/${recipe.id}/shared`, { method: "PUT", cookie, body: { with: level } });
    await share("everyone");
    const get = async <T>(path: string): Promise<T> => {
      const res = await siteRequest(path, { cookie: otherCookie });
      if (!res.ok) throw new Refusal(res.status);
      return res.json<T>();
    };
    const path = `/api/recipes/${recipe.id}`;
    const page = openPage<OwnRecipeResponse>(path, get);
    const list = openPage<OwnRecipesResponse>("/api/recipes", get);
    await vi.waitFor(() => expect([page.page.getState().status, list.page.getState().status]).toEqual(["ready", "ready"]));
    page.stop();
    list.stop();
    await share("me");

    const again = openPage<OwnRecipeResponse>(path, get).page;
    const listAgain = openPage<OwnRecipesResponse>("/api/recipes", get).page;
    await vi.waitFor(() => expect(again.getState()).toMatchObject({ status: "error", error: { status: 404 } }));
    await vi.waitFor(() => {
      const state = listAgain.getState();
      expect(state.status === "ready" && state.data.recipes.map((one) => one.id)).not.toContain(recipe.id);
    });
    expect(keptAnswer(path)).toBeUndefined();
    expect((await siteRequest(`${path}/photos/any`, { cookie: otherCookie })).status).toBe(404);
  });
});

describe("the list of recipes after a write", () => {
  const list = { me: ana, count: 1, limit: 60, recipes: [{ id: "b", name: "Bibingka", owner: ana }] } as unknown as OwnRecipesResponse;
  const saved = (id: string, name: string, count: number) =>
    ({ count, limit: 60, recipe: { id, name, owner: ana, ingredients: [{ id: "i", name: "Eggs", amount: null }], photoId: null } }) as unknown as OwnRecipeResponse;

  it("has the recipe as it was saved, by name, and not the deleted one", () => {
    const added = withSaved(list, saved("a", "Adobo", 2));
    expect(added.recipes.map((one) => one.name)).toEqual(["Adobo", "Bibingka"]);
    expect(added).toMatchObject({ count: 2, recipes: [{ ingredientNames: ["Eggs"], hasPhoto: false }, {}] });
    expect(withSaved(added, saved("a", "Zuppa", 2)).recipes.map((one) => one.name)).toEqual(["Bibingka", "Zuppa"]);
    expect(withoutRecipe(added, "a")).toMatchObject({ count: 1, recipes: [{ id: "b" }] });
  });

  it("is only changed when it is kept", () => {
    changeAnswer<OwnRecipesResponse>("/api/recipes", (kept) => withoutRecipe(kept, "b"));
    expect(keptAnswer("/api/recipes")).toBeUndefined();
  });
});

describe("the kitchen outside its pages", () => {
  const view = (pantry: string[], ownerId = "ana") => ({ me: ana, ownerId, pantry }) as unknown as KitchenResponse;
  const add = (name: string) => (now: KitchenResponse) => ({ ...now, pantry: [...now.pantry, name] });

  function kitchen() {
    const { open, get } = requests();
    const sent: string[] = [];
    const send: Send = (path, options) => {
      sent.push(`${options?.method ?? "GET"} ${path}`);
      return get(path);
    };
    const store = new KitchenStore(send);
    const pantry = () => {
      const state = store.getState();
      return state.status === "ready" ? state.data.pantry : state.status;
    };
    return { open, sent, store, pantry };
  }

  it("is not asked for until a kitchen page opens", async () => {
    const { sent, store } = kitchen();
    await settle();
    expect(sent).toEqual([]);
    stops.push(store.start());
    expect(sent).toEqual(["GET /api/kitchen"]);
  });

  it("saves a tick after its page was left, and still has it on coming back", async () => {
    const { open, sent, store, pantry } = kitchen();
    const leave = store.start();
    open[0]!.answer(view([]));
    await settle();
    const first = store.change("/pantry", "PUT", {}, add("salt"));
    const second = store.change("/pantry", "PUT", {}, add("rice"));
    leave();
    expect(pantry()).toEqual(["salt", "rice"]);
    await settle();
    // One after the other.
    expect(sent).toHaveLength(2);
    open[1]!.answer(view(["salt"]));
    await first;
    expect(pantry()).toEqual(["salt", "rice"]);
    await settle();
    open[2]!.answer(view(["salt", "rice"]));
    await second;
    stops.push(store.start());
    expect(pantry()).toEqual(["salt", "rice"]);
  });

  it("takes a refused change back and asks again", async () => {
    const { open, sent, store, pantry } = kitchen();
    stops.push(store.start());
    open[0]!.answer(view([]));
    await settle();
    const change = store.change("/pantry", "PUT", {}, add("salt"));
    await settle();
    open[1]!.refuse(409);
    await expect(change).rejects.toMatchObject({ status: 409 });
    expect(pantry()).toEqual([]);
    expect(sent.at(-1)).toBe("GET /api/kitchen");
  });

  it("forgets everything when the person logs out, also what was waiting to be saved", async () => {
    const { open, sent, store, pantry } = kitchen();
    store.start()();
    const leave = store.start();
    open[1]!.answer(view([]));
    await settle();
    const first = store.change("/pantry", "PUT", {}, add("salt"));
    const second = store.change("/pantry", "PUT", {}, add("rice"));
    const failed = expect(second).rejects.toThrow();
    leave();
    await settle();
    forgetAnswers();
    expect(pantry()).toBe("loading");
    const asked = sent.length;
    open.at(-1)!.answer(view(["salt"]));
    await first;
    await failed;
    expect(pantry()).toBe("loading");
    expect(sent).toHaveLength(asked);
    expect(keptAnswer("/api/kitchen")).toBeUndefined();
  });

  it("drops what is kept of a kitchen someone left", async () => {
    const { open, store } = kitchen();
    stops.push(store.start());
    open[0]!.answer(view([], "ben"));
    await settle();
    keepAnswer("/api/kitchen/calendar?from=a&to=b", { meals: ["Ben's"] });
    keepAnswer("/api/recipes/r", { me: ana });
    keepAnswer("/api/parties/p", { me: ana });
    const leaving = store.change("/sharing/people/ana", "DELETE");
    await settle();
    open[1]!.answer(view([], "ana"));
    await leaving;
    expect(keptAnswer("/api/kitchen/calendar?from=a&to=b")).toBeUndefined();
    expect(keptAnswer("/api/recipes/r")).toBeUndefined();
    expect(keptAnswer("/api/parties/p")).toBeDefined();
  });
});

describe("the API client", () => {
  it("forgets everything when an answer is not_logged_in", async () => {
    const source = (await import("../src/client/lib/api.ts?raw")).default as string;
    expect(source).toMatch(/if \(error\.error === "not_logged_in"\) \{\s+rememberVisitor\(null\);\s+forgetAnswers\(\);/);
  });
});
