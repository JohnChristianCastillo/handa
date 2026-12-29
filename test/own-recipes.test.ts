// Kitchen access and a person's own recipes through the real API: who may read,
// change and copy one, saving, the recipe limit, photos and the export.

import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import type {
  AdminPeopleResponse,
  AdminPerson,
  AdminPersonResponse,
  MeResponse,
  OwnRecipe,
  OwnRecipeResponse,
  OwnRecipesExportResponse,
  OwnRecipesResponse,
  ParticipantPartyResponse,
} from "../src/shared/api";
import { canChangeRecipe, canReadRecipe, LIMITS } from "../src/shared/rules";
import { addPeople, adminJson, adminRequest, apiJson, createParty, loginAs, ORIGIN, siteRequest, testApp } from "./helpers";

function jpeg(size: number, mark = 1): Uint8Array {
  const bytes = new Uint8Array(size);
  bytes.set([0xff, 0xd8, 0xff, 0xe0]);
  bytes[size - 1] = mark;
  return bytes;
}

async function kitchenOn(...persons: AdminPerson[]): Promise<void> {
  for (const person of persons) await adminJson(`/people/${person.id}/kitchen`, { method: "PUT" });
}

/** Someone with Kitchen and their login. */
async function cook(name: string): Promise<{ person: AdminPerson; cookie: string }> {
  const [person] = await addPeople(name);
  await kitchenOn(person!);
  return { person: person!, cookie: await loginAs(person!) };
}

const SOUP = {
  name: "Tomato soup",
  course: "starter",
  url: "example.com/soup",
  body: "Secret family method",
  serves: "4",
  ingredients: [{ name: "Tomatoes", amount: "1 kg" }, { name: "Basil" }, { name: "Salt", amount: "a pinch" }],
};

function post(cookie: string | null, body: unknown = SOUP): Promise<Response> {
  return siteRequest("/api/recipes", { method: "POST", cookie, body });
}

async function add(cookie: string, body: unknown = SOUP): Promise<OwnRecipe> {
  return (await apiJson<OwnRecipeResponse>("/recipes", { method: "POST", cookie, body })).recipe;
}

async function read(cookie: string, id: string): Promise<OwnRecipe> {
  return (await apiJson<OwnRecipeResponse>(`/recipes/${id}`, { cookie })).recipe;
}

function share(cookie: string, id: string): Promise<unknown> {
  return apiJson(`/recipes/${id}/shared`, { method: "PUT", cookie, body: { with: "everyone" } });
}

function list(cookie: string): Promise<OwnRecipesResponse> {
  return apiJson<OwnRecipesResponse>("/recipes", { cookie });
}

async function upload(cookie: string | null, id: string, full = jpeg(2000), thumb = jpeg(300)): Promise<Response> {
  const form = new FormData();
  form.append("full", new File([full], "photo.jpg", { type: "image/jpeg" }));
  form.append("thumb", new File([thumb], "thumb.jpg", { type: "image/jpeg" }));
  const headers: Record<string, string> = { Origin: ORIGIN };
  if (cookie) headers["Cookie"] = cookie;
  return testApp.request(`${ORIGIN}/api/recipes/${id}/photo`, { method: "PUT", body: form, headers }, env);
}

async function uploaded(cookie: string, id: string): Promise<string> {
  const res = await upload(cookie, id);
  expect(res.status).toBe(200);
  return (await res.json<OwnRecipeResponse>()).recipe.photoId!;
}

async function stored(recipeId: string, photoId: string): Promise<[boolean, boolean]> {
  const key = `recipes/${recipeId}/${photoId}`;
  const [full, thumb] = await Promise.all([env.PHOTOS.head(key), env.PHOTOS.head(`${key}-thumb`)]);
  return [full !== null, thumb !== null];
}

/** Fills a person's recipes up to `count` straight in the database: the API would hit the write rate limit. */
async function fill(personId: string, count: number): Promise<void> {
  await env.DB.batch(
    Array.from({ length: count }, (_, i) =>
      env.DB.prepare(
        "INSERT INTO own_recipe (id, person_id, name, course, created_at, updated_at) VALUES (?, ?, ?, 'main', 1, 1)",
      ).bind(`${personId}-${i}`, personId, `Dish ${i}`),
    ),
  );
}

describe("recipe rules", () => {
  const recipe = { ownerId: "ana", ownerHasKitchen: true, sharedWith: "me" } as const;
  const viewer = { personId: "ben", hasKitchen: true, sameKitchen: false };

  it("only me: only the owner reads and changes it, also in a shared kitchen", () => {
    expect(canReadRecipe({ ...viewer, personId: "ana" }, recipe)).toBeNull();
    expect(canChangeRecipe({ ...viewer, personId: "ana" }, recipe)).toBeNull();
    for (const sameKitchen of [true, false]) {
      expect(canReadRecipe({ ...viewer, sameKitchen }, recipe)).toBe("not_readable");
      expect(canChangeRecipe({ ...viewer, sameKitchen }, recipe)).toBe("not_readable");
    }
  });

  it("my kitchen: the people in the same kitchen read it, only the owner changes it", () => {
    const shared = { ...recipe, sharedWith: "kitchen" } as const;
    expect(canReadRecipe({ ...viewer, sameKitchen: true }, shared)).toBeNull();
    expect(canChangeRecipe({ ...viewer, sameKitchen: true }, shared)).toBe("not_author");
    expect(canReadRecipe(viewer, shared)).toBe("not_readable");
    expect(canReadRecipe({ ...viewer, personId: "ana" }, shared)).toBeNull();
  });

  it("everyone: all people with Kitchen read it, only the owner changes it", () => {
    const shared = { ...recipe, sharedWith: "everyone" } as const;
    expect(canReadRecipe(viewer, shared)).toBeNull();
    expect(canChangeRecipe(viewer, shared)).toBe("not_author");
    expect(canReadRecipe({ ...viewer, hasKitchen: false }, shared)).toBe("not_readable");
  });

  it("nobody reads a recipe whose owner has no access any more", () => {
    const gone = { ownerId: "ana", ownerHasKitchen: false, sharedWith: "everyone" } as const;
    expect(canReadRecipe({ ...viewer, sameKitchen: true }, gone)).toBe("not_readable");
    expect(canReadRecipe({ ...viewer, personId: "ana" }, gone)).toBe("not_readable");
  });
});

describe("recipes: who may do what", () => {
  type State = "private" | "shared" | "deleted";
  type Actor = "owner" | "other" | "noAccess" | "loggedOut";

  // [reading and the photo, changing, copying]
  const expected: Record<State, Record<Actor, [number, number, number]>> = {
    private: { owner: [200, 200, 409], other: [404, 404, 404], noAccess: [404, 404, 404], loggedOut: [401, 401, 401] },
    shared: { owner: [200, 200, 409], other: [200, 403, 201], noAccess: [404, 404, 404], loggedOut: [401, 401, 401] },
    deleted: { owner: [404, 404, 404], other: [404, 404, 404], noAccess: [404, 404, 404], loggedOut: [401, 401, 401] },
  };

  for (const state of ["private", "shared", "deleted"] as const) {
    it(`a ${state} recipe`, async () => {
      const owner = await cook("Owner");
      const other = await cook("Other");
      const [plain] = await addPeople("Plain");
      const cookies: Record<Actor, string | null> = {
        owner: owner.cookie,
        other: other.cookie,
        noAccess: await loginAs(plain!),
        loggedOut: null,
      };
      const { id } = await add(owner.cookie);
      const photoId = await uploaded(owner.cookie, id);
      // A deleted recipe was shared before, so only the deletion hides it.
      if (state !== "private") await share(owner.cookie, id);
      if (state === "deleted") {
        expect((await siteRequest(`/api/recipes/${id}`, { method: "DELETE", cookie: owner.cookie })).status).toBe(204);
      }

      for (const actor of ["loggedOut", "noAccess", "other", "owner"] as const) {
        const cookie = cookies[actor];
        const [reading, changing, copying] = expected[state][actor];
        const status = async (path: string, method = "GET", body: unknown = {}) =>
          (await siteRequest(`/api/recipes/${id}${path}`, { method, cookie, body })).status;

        expect(await status(""), `${actor} reads`).toBe(reading);
        expect(await status(`/photos/${photoId}`), `${actor} sees the photo`).toBe(reading);
        expect(await status(`/photos/${photoId}/thumb`), `${actor} sees the thumbnail`).toBe(reading);
        expect(await status("/copy", "POST"), `${actor} copies`).toBe(copying);

        const updatedAt = state === "deleted" ? 1 : (await read(owner.cookie, id)).updatedAt;
        expect(await status("", "PATCH", { updatedAt, name: "Soup" }), `${actor} saves`).toBe(changing);
        if (actor !== "owner") {
          // Refused, so the recipe is untouched for the next actor.
          expect(await status("/shared", "PUT", { with: "everyone" }), `${actor} shares`).toBe(changing);
          expect(await status("/shared", "PUT", { with: "me" }), `${actor} unshares`).toBe(changing);
          expect(await status("/photo", "DELETE"), `${actor} removes the photo`).toBe(changing);
          expect((await upload(cookie, id)).status, `${actor} uploads a photo`).toBe(changing);
          expect(await status("", "DELETE"), `${actor} deletes`).toBe(changing);
        }
      }
      if (state !== "deleted") {
        const after = await read(owner.cookie, id);
        expect(after).toMatchObject({ name: "Soup", sharedWith: state === "shared" ? "everyone" : "me", photoId });
      }
    });
  }

  it("without Kitchen every recipe endpoint is 404, and logged out 401", async () => {
    const [plain] = await addPeople("Plain");
    const cookie = await loginAs(plain!);
    for (const path of ["/api/recipes", "/api/recipes/export"]) {
      expect((await siteRequest(path, { cookie })).status).toBe(404);
      expect((await siteRequest(path)).status).toBe(401);
    }
    expect((await post(cookie)).status).toBe(404);
    expect((await post(null)).status).toBe(401);
  });

  it("the list holds mine and the shared ones, without their text", async () => {
    const ana = await cook("Ana");
    const ben = await cook("Ben");
    const mine = await add(ben.cookie, { name: "Bread", course: "side" });
    const secret = await add(ana.cookie, { ...SOUP, name: "Secret soup" });
    const shared = await add(ana.cookie);
    await share(ana.cookie, shared.id);

    const res = await siteRequest("/api/recipes", { cookie: ben.cookie });
    const text = await res.text();
    expect(text).not.toContain("Secret family method");
    const { recipes, count, limit } = JSON.parse(text) as OwnRecipesResponse;
    expect([count, limit]).toEqual([1, LIMITS.recipesPerPerson]);
    const ids = recipes.map((recipe) => recipe.id);
    expect(ids).toContain(mine.id);
    expect(ids).not.toContain(secret.id);
    expect(recipes.find((recipe) => recipe.id === shared.id)).toMatchObject({
      name: "Tomato soup",
      owner: { id: ana.person.id, name: ana.person.name },
      sharedWith: "everyone",
      ingredientNames: ["Tomatoes", "Basil", "Salt"],
      hasPhoto: false,
      photoId: null,
    });

    // Private again: gone for Ben.
    await apiJson(`/recipes/${shared.id}/shared`, { method: "PUT", cookie: ana.cookie, body: { with: "me" } });
    expect((await list(ben.cookie)).recipes.map((recipe) => recipe.id)).not.toContain(shared.id);
  });
});

describe("Kitchen access", () => {
  it("is off by default, shows in /api/me and only the admin switches it", async () => {
    const [ana] = await addPeople("Ana");
    const cookie = await loginAs(ana!);
    expect(ana).toMatchObject({ kitchen: false, recipeLimit: null });
    expect((await apiJson<MeResponse>("/me", { cookie })).kitchen).toBe(false);
    for (const path of ["kitchen", "kitchen/limit"]) {
      const res = await adminRequest(`/people/${ana!.id}/${path}`, { method: "PUT", token: null, body: {}, headers: { Cookie: cookie } });
      expect(res.status).toBe(401);
    }
    const { person } = await adminJson<AdminPersonResponse>(`/people/${ana!.id}/kitchen`, { method: "PUT" });
    expect(person.kitchen).toBe(true);
    expect((await apiJson<MeResponse>("/me", { cookie })).kitchen).toBe(true);
  });

  it("switching off hides everything and switching on brings it back, the limit included", async () => {
    const ana = await cook("Ana");
    const ben = await cook("Ben");
    const { id } = await add(ana.cookie);
    await share(ana.cookie, id);
    await adminJson(`/people/${ana.person.id}/kitchen/limit`, { method: "PUT", body: { recipeLimit: 7 } });

    const off = await adminJson<AdminPersonResponse>(`/people/${ana.person.id}/kitchen`, { method: "DELETE" });
    expect(off.person).toMatchObject({ kitchen: false, recipeLimit: 7 });
    expect((await siteRequest(`/api/recipes/${id}`, { cookie: ana.cookie })).status).toBe(404);
    expect((await siteRequest(`/api/recipes/${id}`, { cookie: ben.cookie })).status).toBe(404);
    expect((await list(ben.cookie)).recipes.map((recipe) => recipe.id)).not.toContain(id);
    const limit = await adminRequest(`/people/${ana.person.id}/kitchen/limit`, { method: "PUT", body: { recipeLimit: 9 } });
    expect(limit.status).toBe(409);

    await kitchenOn(ana.person);
    expect((await read(ben.cookie, id)).name).toBe("Tomato soup");
    expect(await list(ana.cookie)).toMatchObject({ count: 1, limit: 7 });
  });

  it("removing a person removes their access, and nobody reads their recipes", async () => {
    const ana = await cook("Ana");
    const ben = await cook("Ben");
    const { id } = await add(ana.cookie);
    await share(ana.cookie, id);
    expect((await adminRequest(`/people/${ana.person.id}`, { method: "DELETE" })).status).toBe(204);
    expect(await env.DB.prepare("SELECT 1 FROM kitchen_access WHERE person_id = ?").bind(ana.person.id).first()).toBeNull();
    expect((await siteRequest(`/api/recipes/${id}`, { cookie: ben.cookie })).status).toBe(404);
  });

  it("no admin response contains recipe data", async () => {
    const ana = await cook("Ana");
    const marker = `Marker${crypto.randomUUID()}`;
    const recipe = await add(ana.cookie, {
      name: `${marker} name`,
      course: "main",
      url: `https://example.com/${marker}`,
      body: `${marker} text`,
      serves: marker.slice(0, 40),
      ingredients: [{ name: `${marker} item`, amount: "1" }],
    });
    await share(ana.cookie, recipe.id);
    const party = await createParty({ guests: [ana.person] });
    const answers = [
      await adminRequest("/people"),
      await adminRequest(`/people/${ana.person.id}/kitchen`, { method: "PUT" }),
      await adminRequest(`/people/${ana.person.id}/kitchen/limit`, { method: "PUT", body: { recipeLimit: 5 } }),
      await adminRequest(`/people/${ana.person.id}/link`, { method: "POST" }),
      await adminRequest("/parties"),
      await adminRequest(`/parties/${party.party.id}`),
      await adminRequest(`/people/${ana.person.id}/kitchen`, { method: "DELETE" }),
    ];
    for (const res of answers) {
      expect(res.status).toBe(200);
      const text = await res.text();
      expect(text).not.toContain(marker.slice(0, 30));
      expect(text).not.toContain(recipe.id);
    }
    // Exactly these fields, so nothing such as a recipe count slips in later.
    const { people } = await adminJson<AdminPeopleResponse>("/people");
    expect(Object.keys(people.find((person) => person.id === ana.person.id)!).sort()).toEqual([
      "createdAt", "emailProblem", "emailStatus", "emailsUnconfirmed", "googleEmail", "hasLink", "id", "isHost", "kitchen", "linkVersion", "name", "recipeLimit",
    ]);
  });
});

describe("recipes: saving", () => {
  it("stores what was sent, cleaned up", async () => {
    const { cookie, person } = await cook("Ana");
    const recipe = await add(cookie);
    expect(recipe).toMatchObject({
      name: "Tomato soup",
      course: "starter",
      url: "https://example.com/soup",
      body: "Secret family method",
      serves: "4",
      sharedWith: "me",
      photoId: null,
      owner: { id: person.id, name: person.name },
    });
    expect(recipe.ingredients.map(({ name, amount }) => [name, amount])).toEqual([["Tomatoes", "1 kg"], ["Basil", null], ["Salt", "a pinch"]]);
    expect(await read(cookie, recipe.id)).toEqual(recipe);
  });

  it("keeps ingredient ids, and adds, removes and reorders the rest", async () => {
    const { cookie } = await cook("Ana");
    const before = await add(cookie);
    const [tomatoes, , salt] = before.ingredients;
    const { recipe } = await apiJson<OwnRecipeResponse>(`/recipes/${before.id}`, {
      method: "PATCH",
      cookie,
      body: {
        updatedAt: before.updatedAt,
        ingredients: [{ id: salt!.id, name: "Sea salt", amount: "1 tsp" }, { name: "Cream" }, { id: tomatoes!.id, name: "Tomatoes", amount: "2 kg" }],
      },
    });
    expect(recipe.ingredients.map(({ name, amount }) => [name, amount])).toEqual([["Sea salt", "1 tsp"], ["Cream", null], ["Tomatoes", "2 kg"]]);
    expect(recipe.ingredients[0]!.id).toBe(salt!.id);
    expect(recipe.ingredients[2]!.id).toBe(tomatoes!.id);
    expect(before.ingredients.map((row) => row.id)).not.toContain(recipe.ingredients[1]!.id);
    expect(recipe.updatedAt).toBeGreaterThan(before.updatedAt);
    // What was not sent stays.
    expect(recipe).toMatchObject({ name: before.name, url: before.url, body: before.body, serves: before.serves });
  });

  it("a stale version answers 409 and writes nothing", async () => {
    const { cookie } = await cook("Ana");
    const first = await add(cookie);
    const save = (updatedAt: number, name: string) =>
      siteRequest(`/api/recipes/${first.id}`, { method: "PATCH", cookie, body: { updatedAt, name, ingredients: [{ name }] } });
    expect((await save(first.updatedAt, "Second")).status).toBe(200);
    const second = await read(cookie, first.id);
    const stale = await save(first.updatedAt, "Third");
    expect(stale.status).toBe(409);
    expect(await stale.json()).toEqual({ error: "recipe_changed" });
    expect(await read(cookie, first.id)).toEqual(second);
  });

  it("two saves of the same version at once: one wins, whole", async () => {
    const { cookie } = await cook("Ana");
    const { id, updatedAt } = await add(cookie);
    const results = await Promise.all(
      ["Left", "Right"].map((name) =>
        siteRequest(`/api/recipes/${id}`, { method: "PATCH", cookie, body: { updatedAt, name, ingredients: [{ name }] } }),
      ),
    );
    expect(results.map((res) => res.status).sort()).toEqual([200, 409]);
    const after = await read(cookie, id);
    expect(after.ingredients.map((row) => row.name)).toEqual([after.name]);
  });

  it("sharing and a new photo are not a new version", async () => {
    const { cookie } = await cook("Ana");
    const { id, updatedAt } = await add(cookie);
    await share(cookie, id);
    await uploaded(cookie, id);
    expect((await read(cookie, id)).updatedAt).toBe(updatedAt);
  });

  it("refuses an ingredient id of another recipe, and the same id twice", async () => {
    const { cookie } = await cook("Ana");
    const mine = await add(cookie);
    const other = await add(cookie, { ...SOUP, name: "Other soup" });
    const save = (ingredients: unknown) =>
      siteRequest(`/api/recipes/${mine.id}`, { method: "PATCH", cookie, body: { updatedAt: mine.updatedAt, ingredients } });
    const stolen = await save([{ id: other.ingredients[0]!.id, name: "Stolen" }]);
    expect(stolen.status).toBe(400);
    expect(await stolen.json()).toEqual({ error: "unknown_ingredient" });
    const id = mine.ingredients[0]!.id;
    expect((await save([{ id, name: "One" }, { id, name: "Two" }])).status).toBe(400);
    expect(await read(cookie, mine.id)).toEqual(mine);
    expect(await read(cookie, other.id)).toEqual(other);
  });

  it("checks the link and the limits", async () => {
    const { cookie } = await cook("Ana");
    const bad = await post(cookie, { ...SOUP, url: "javascript:alert(1)" });
    expect(bad.status).toBe(400);
    expect(await bad.json()).toEqual({ error: "recipe_url" });
    const rows = (count: number) => Array.from({ length: count }, (_, i) => ({ name: `Item ${i}` }));
    for (const wrong of [
      { name: " " },
      { name: "x".repeat(LIMITS.name + 1) },
      { course: "snack" },
      { serves: "x".repeat(LIMITS.serves + 1) },
      { body: "x".repeat(LIMITS.recipeBody + 1) },
      { ingredients: rows(LIMITS.ingredientsPerRecipe + 1) },
      { ingredients: [{ name: "Salt", amount: "x".repeat(LIMITS.amount + 1) }] },
    ]) {
      expect((await post(cookie, { ...SOUP, ...wrong })).status).toBe(400);
    }
    expect((await add(cookie, { ...SOUP, ingredients: rows(LIMITS.ingredientsPerRecipe) })).ingredients).toHaveLength(LIMITS.ingredientsPerRecipe);
    expect((await list(cookie)).count).toBe(1);
  });
});

describe("recipes: the limit", () => {
  it("number 60 works, 61 is refused, and a deleted recipe frees a place", async () => {
    const { person, cookie } = await cook("Ana");
    await fill(person.id, 59);
    const last = await add(cookie);
    const over = await post(cookie);
    expect(over.status).toBe(409);
    expect(await over.json()).toEqual({ error: "recipe_limit" });
    expect((await list(cookie)).count).toBe(60);
    expect((await siteRequest(`/api/recipes/${last.id}`, { method: "DELETE", cookie })).status).toBe(204);
    expect((await post(cookie)).status).toBe(201);
  });

  it("a copy counts, and is refused at the limit without leaving files", async () => {
    const ana = await cook("Ana");
    const ben = await cook("Ben");
    const { id } = await add(ana.cookie);
    await uploaded(ana.cookie, id);
    await share(ana.cookie, id);
    await adminJson(`/people/${ben.person.id}/kitchen/limit`, { method: "PUT", body: { recipeLimit: 1 } });
    const copy = () => siteRequest(`/api/recipes/${id}/copy`, { method: "POST", cookie: ben.cookie });
    expect((await copy()).status).toBe(201);
    expect((await list(ben.cookie)).count).toBe(1);
    const files = (await env.PHOTOS.list({ prefix: "recipes/" })).objects.length;
    const over = await copy();
    expect(over.status).toBe(409);
    expect(await over.json()).toEqual({ error: "recipe_limit" });
    expect((await env.PHOTOS.list({ prefix: "recipes/" })).objects.length).toBe(files);
  });

  it("two requests at once for the last place store one", async () => {
    const { person, cookie } = await cook("Ana");
    await fill(person.id, 59);
    const results = await Promise.all([post(cookie), post(cookie)]);
    expect(results.map((res) => res.status).sort()).toEqual([201, 409]);
    expect((await list(cookie)).count).toBe(60);
    // The refused one left no loose ingredients either.
    const loose = await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM own_recipe_ingredient WHERE recipe_id NOT IN (SELECT id FROM own_recipe)",
    ).first<{ n: number }>();
    expect(loose!.n).toBe(0);
  });

  it("a limit below the count deletes nothing and still allows editing and deleting", async () => {
    const { person, cookie } = await cook("Ana");
    const first = await add(cookie);
    const second = await add(cookie);
    await adminJson(`/people/${person.id}/kitchen/limit`, { method: "PUT", body: { recipeLimit: 1 } });
    expect(await list(cookie)).toMatchObject({ count: 2, limit: 1 });
    expect((await post(cookie)).status).toBe(409);
    const save = await siteRequest(`/api/recipes/${first.id}`, { method: "PATCH", cookie, body: { updatedAt: first.updatedAt, name: "Changed" } });
    expect(save.status).toBe(200);
    expect((await siteRequest(`/api/recipes/${second.id}`, { method: "DELETE", cookie })).status).toBe(204);
    expect((await post(cookie)).status).toBe(409);
  });

  it("goes from 1 to 500, and null is the default again", async () => {
    const { person, cookie } = await cook("Ana");
    const set = (recipeLimit: unknown) => adminRequest(`/people/${person.id}/kitchen/limit`, { method: "PUT", body: { recipeLimit } });
    for (const wrong of [0, 501, 2.5, "10", undefined]) expect((await set(wrong)).status).toBe(400);
    expect((await set(500)).status).toBe(200);
    expect((await list(cookie)).limit).toBe(500);
    expect((await set(null)).status).toBe(200);
    expect((await list(cookie)).limit).toBe(LIMITS.recipesPerPerson);
  });
});

describe("recipes: photos and copies", () => {
  it("a new photo replaces the old files, and deleting the recipe deletes them", async () => {
    const { cookie } = await cook("Ana");
    const { id } = await add(cookie);
    const first = await uploaded(cookie, id);
    expect(await stored(id, first)).toEqual([true, true]);
    const second = await uploaded(cookie, id);
    expect(await stored(id, first)).toEqual([false, false]);
    expect((await siteRequest(`/api/recipes/${id}/photos/${first}`, { cookie })).status).toBe(404);
    const res = await siteRequest(`/api/recipes/${id}/photos/${second}/thumb`, { cookie });
    expect(res.headers.get("Content-Type")).toBe("image/jpeg");
    expect(res.headers.get("Cache-Control")).toBe("private, max-age=604800, immutable");
    expect((await res.arrayBuffer()).byteLength).toBe(300);
    await siteRequest(`/api/recipes/${id}`, { method: "DELETE", cookie });
    expect(await stored(id, second)).toEqual([false, false]);
  });

  it("removing the photo deletes its files", async () => {
    const { cookie } = await cook("Ana");
    const { id } = await add(cookie);
    const photoId = await uploaded(cookie, id);
    const { recipe } = await apiJson<OwnRecipeResponse>(`/recipes/${id}/photo`, { method: "DELETE", cookie });
    expect(recipe.photoId).toBeNull();
    expect(await stored(id, photoId)).toEqual([false, false]);
  });

  it("refuses files that are too large or not a JPEG", async () => {
    const { cookie } = await cook("Ana");
    const { id } = await add(cookie);
    expect((await upload(cookie, id, jpeg(LIMITS.photoBytes + 1))).status).toBe(413);
    expect((await upload(cookie, id, new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).status).toBe(415);
    expect((await read(cookie, id)).photoId).toBeNull();
  });

  it("a copy is private, has its own photo and ids, and lives on by itself", async () => {
    const ana = await cook("Ana");
    const ben = await cook("Ben");
    const original = await add(ana.cookie);
    const photoId = await uploaded(ana.cookie, original.id);
    await share(ana.cookie, original.id);
    const { recipe: copy } = await apiJson<OwnRecipeResponse>(`/recipes/${original.id}/copy`, { method: "POST", cookie: ben.cookie });
    expect(copy).toMatchObject({ name: original.name, body: original.body, url: original.url, serves: original.serves, sharedWith: "me" });
    expect(copy.owner.id).toBe(ben.person.id);
    expect(copy.id).not.toBe(original.id);
    expect(copy.photoId).not.toBe(photoId);
    expect(copy.ingredients.map(({ name, amount }) => [name, amount])).toEqual(original.ingredients.map(({ name, amount }) => [name, amount]));
    const originalIds = original.ingredients.map((row) => row.id);
    expect(copy.ingredients.some((row) => originalIds.includes(row.id))).toBe(false);
    expect((await siteRequest(`/api/recipes/${copy.id}`, { cookie: ana.cookie })).status).toBe(404);

    await siteRequest(`/api/recipes/${original.id}`, { method: "DELETE", cookie: ana.cookie });
    expect(await read(ben.cookie, copy.id)).toEqual(copy);
    expect(await stored(copy.id, copy.photoId!)).toEqual([true, true]);
  });
});

describe("recipes: the export", () => {
  it("holds all my recipes in full, private and shared, and none of someone else's", async () => {
    const ana = await cook("Ana");
    const ben = await cook("Ben");
    const secret = await add(ana.cookie, { ...SOUP, name: "A secret" });
    const open = await add(ana.cookie, { ...SOUP, name: "B shared" });
    await share(ana.cookie, open.id);
    const gone = await add(ana.cookie, { ...SOUP, name: "C deleted" });
    await siteRequest(`/api/recipes/${gone.id}`, { method: "DELETE", cookie: ana.cookie });
    const bens = await add(ben.cookie, { ...SOUP, name: "D from Ben" });
    await share(ben.cookie, bens.id);

    const { recipes } = await apiJson<OwnRecipesExportResponse>("/recipes/export", { cookie: ana.cookie });
    expect(recipes).toEqual([await read(ana.cookie, secret.id), await read(ana.cookie, open.id)]);
  });
});

describe("what the recipe pages need", () => {
  it("says who I am and how much room I have, on the list and on one recipe", async () => {
    const [ana, ben] = [await cook("Page Ana"), await cook("Page Ben")];
    const mine = await add(ana.cookie);
    await share(ana.cookie, mine.id);
    const list = await apiJson<OwnRecipesResponse>("/recipes", { cookie: ana.cookie });
    expect(list).toMatchObject({ me: { id: ana.person.id }, count: 1, limit: LIMITS.recipesPerPerson });
    // Someone else's recipe comes with my own room, not its owner's.
    const seen = await apiJson<OwnRecipeResponse>(`/recipes/${mine.id}`, { cookie: ben.cookie });
    expect(seen).toMatchObject({ me: { id: ben.person.id }, recipe: { owner: { id: ana.person.id } }, count: 0, limit: LIMITS.recipesPerPerson });
  });

  it("tells a party page whether its guest has Kitchen", async () => {
    const ana = await cook("Party page Ana");
    const [ben] = await addPeople("Party page Ben");
    const view = await createParty({ guests: [ana.person, ben!] });
    const kitchen = async (cookie: string) => (await apiJson<ParticipantPartyResponse>(`/parties/${view.party.id}`, { cookie })).kitchen;
    expect(await kitchen(ana.cookie)).toBe(true);
    expect(await kitchen(await loginAs(ben!))).toBe(false);
  });
});
