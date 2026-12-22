// Recipes through the real API: who may read and write one (in every phase),
// which links are accepted, and that the recipe belongs to the dish.

import { describe, expect, it } from "vitest";
import type { PartyView, RecipeResponse } from "../src/shared/api";
import { normaliseRecipeBody, normaliseRecipeUrl, recipeSite } from "../src/shared/recipe";
import { LIMITS } from "../src/shared/rules";
import { addPeople, adminJson, adminRequest, apiJson, createParty, loginAs, setPhase, siteRequest } from "./helpers";

type Phase = "open" | "locked" | "over";

interface World {
  partyId: string;
  /** Ana's idea; Ben makes it. */
  ideaId: string;
  cookies: { ana: string; ben: string; cy: string; host: string; ed: string };
}

/**
 * Ana, Ben, Cy and the host are guests, Ed is not. Ana adds the idea and Ben
 * takes it before the lock, then the party moves to `phase`.
 */
async function setup(phase: Phase = "open"): Promise<World> {
  const [ana, ben, cy, host, ed] = await addPeople("Ana", "Ben", "Cy", "Host", "Ed");
  await adminJson(`/people/${host!.id}/me`, { method: "POST" });
  const view = await createParty({ guests: [ana!, ben!, cy!, host!] });
  const partyId = view.party.id;
  const cookies = {
    ana: await loginAs(ana!),
    ben: await loginAs(ben!),
    cy: await loginAs(cy!),
    host: await loginAs(host!),
    ed: await loginAs(ed!),
  };
  const added = await apiJson<PartyView>(`/parties/${partyId}/ideas`, {
    method: "POST",
    cookie: cookies.ana,
    body: { name: "Leche flan", course: "dessert" },
  });
  const ideaId = added.ideas.find((idea) => idea.name === "Leche flan")!.id;
  await apiJson(`/parties/${partyId}/ideas/${ideaId}/claim`, { method: "POST", cookie: cookies.ben });
  if (phase !== "open") await setPhase(partyId, phase);
  return { partyId, ideaId, cookies };
}

const path = (w: World, ideaId = w.ideaId) => `/api/parties/${w.partyId}/ideas/${ideaId}/recipe`;

function put(w: World, cookie: string, body: unknown, ideaId?: string) {
  return siteRequest(path(w, ideaId), { method: "PUT", cookie, body });
}

async function read(w: World, cookie: string): Promise<RecipeResponse> {
  const res = await siteRequest(path(w), { cookie });
  expect(res.status).toBe(200);
  return res.json<RecipeResponse>();
}

const hasRecipe = (view: PartyView, ideaId: string) => view.ideas.find((idea) => idea.id === ideaId)!.hasRecipe;

describe("recipes: who may read and write", () => {
  for (const phase of ["open", "locked", "over"] as const) {
    for (const actor of ["ana", "ben", "host"] as const) {
      it(`${actor === "ana" ? "the author" : actor === "ben" ? "a cook" : "the host"} can, ${phase}`, async () => {
        const w = await setup(phase);
        const cookie = w.cookies[actor];

        const saved = await put(w, cookie, { url: "https://example.com/flan", body: "Caramel first." });
        expect(saved.status).toBe(200);
        expect(hasRecipe(await saved.json<PartyView>(), w.ideaId)).toBe(true);
        // Every guest reads it, also one who may not change it.
        const { recipe } = await read(w, w.cookies.cy);
        expect(recipe).toMatchObject({ url: "https://example.com/flan", body: "Caramel first." });

        const changed = await put(w, cookie, { url: null, body: "Only text now." });
        expect(changed.status).toBe(200);
        expect((await read(w, w.cookies.ana)).recipe).toMatchObject({ url: null, body: "Only text now." });

        const removed = await siteRequest(path(w), { method: "DELETE", cookie });
        expect(removed.status).toBe(200);
        expect(hasRecipe(await removed.json<PartyView>(), w.ideaId)).toBe(false);
        expect((await read(w, w.cookies.ben)).recipe).toBeNull();
      });
    }
  }

  it("another guest reads it but gets 403 for changing it", async () => {
    const w = await setup();
    await put(w, w.cookies.ana, { body: "Mine." });
    const res = await put(w, w.cookies.cy, { body: "Yours." });
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "not_author" });
    expect((await siteRequest(path(w), { method: "DELETE", cookie: w.cookies.cy })).status).toBe(403);
    expect((await read(w, w.cookies.cy)).recipe?.body).toBe("Mine.");
  });

  it("a non-guest gets 404 for reading, saving and removing", async () => {
    const w = await setup();
    await put(w, w.cookies.ana, { body: "Secret family way." });
    expect((await siteRequest(path(w), { cookie: w.cookies.ed })).status).toBe(404);
    expect((await put(w, w.cookies.ed, { body: "Mine now." })).status).toBe(404);
    expect((await siteRequest(path(w), { method: "DELETE", cookie: w.cookies.ed })).status).toBe(404);
    expect((await siteRequest(path(w))).status).toBe(401);
    expect((await read(w, w.cookies.ana)).recipe?.body).toBe("Secret family way.");
  });

  it("an unknown or deleted idea is 404", async () => {
    const w = await setup();
    expect((await siteRequest(path(w, "no-such-idea"), { cookie: w.cookies.ana })).status).toBe(404);
    expect((await put(w, w.cookies.ana, { body: "x" }, "no-such-idea")).status).toBe(404);
    const other = await apiJson<PartyView>(`/parties/${w.partyId}/ideas`, {
      method: "POST",
      cookie: w.cookies.ana,
      body: { name: "Turon", course: "dessert" },
    });
    const turon = other.ideas.find((idea) => idea.name === "Turon")!.id;
    await put(w, w.cookies.ana, { body: "Roll and fry." }, turon);
    await apiJson(`/parties/${w.partyId}/ideas/${turon}`, { method: "DELETE", cookie: w.cookies.ana });
    expect((await siteRequest(path(w, turon), { cookie: w.cookies.ana })).status).toBe(404);
    expect((await put(w, w.cookies.ana, { body: "Again." }, turon)).status).toBe(404);
  });

  it("the admin can remove it", async () => {
    const w = await setup("over");
    await put(w, w.cookies.ana, { url: "example.com/flan" });
    const view = await adminJson<PartyView>(`/parties/${w.partyId}/ideas/${w.ideaId}/recipe`, { method: "DELETE" });
    expect(hasRecipe(view, w.ideaId)).toBe(false);
    expect((await adminRequest(`/parties/${w.partyId}/ideas/no-such-idea/recipe`, { method: "DELETE" })).status).toBe(404);
  });
});

describe("recipes: what is accepted", () => {
  it("adds https:// to a bare address and keeps http and https", async () => {
    const w = await setup();
    await put(w, w.cookies.ana, { url: "  www.example.com/flan?x=1  " });
    expect((await read(w, w.cookies.ana)).recipe?.url).toBe("https://www.example.com/flan?x=1");
    await put(w, w.cookies.ana, { url: "http://example.org/a" });
    expect((await read(w, w.cookies.ana)).recipe?.url).toBe("http://example.org/a");
  });

  it("refuses anything that is not a web address and keeps the old recipe", async () => {
    const w = await setup();
    await put(w, w.cookies.ana, { url: "https://example.com/flan" });
    for (const url of ["javascript:alert(1)", "JavaScript:alert(1)", "data:text/html,<b>x</b>", "ftp://example.com/a", "chicken adobo", "flan", "mailto:a@b.c"]) {
      const res = await put(w, w.cookies.ana, { url, body: "Text too." });
      expect(res.status, url).toBe(400);
      expect(await res.json()).toEqual({ error: "recipe_url" });
    }
    expect((await read(w, w.cookies.ana)).recipe).toMatchObject({ url: "https://example.com/flan", body: null });
  });

  it("refuses text and links over the limits", async () => {
    const w = await setup();
    expect((await put(w, w.cookies.ana, { body: "x".repeat(LIMITS.recipeBody + 1) })).status).toBe(400);
    expect((await put(w, w.cookies.ana, { url: `https://example.com/${"a".repeat(LIMITS.recipeUrl)}` })).status).toBe(400);
    expect((await put(w, w.cookies.ana, { body: "x".repeat(LIMITS.recipeBody) })).status).toBe(200);
  });

  it("keeps text that looks like HTML exactly as typed, line breaks included", async () => {
    const w = await setup();
    const body = '<script>alert("hi")</script>\r\n<b>Step 1</b> & <i>stir</i>\n\nDone.';
    await put(w, w.cookies.ana, { body });
    const res = await siteRequest(path(w), { cookie: w.cookies.ana });
    expect(res.headers.get("Content-Type")).toMatch(/^application\/json/);
    expect((await res.json<RecipeResponse>()).recipe?.body).toBe('<script>alert("hi")</script>\n<b>Step 1</b> & <i>stir</i>\n\nDone.');
  });

  it("saving an empty recipe removes it", async () => {
    const w = await setup();
    await put(w, w.cookies.ana, { url: "example.com", body: "Text" });
    const res = await put(w, w.cookies.ana, { url: "  ", body: " \n " });
    expect(res.status).toBe(200);
    expect(hasRecipe(await res.json<PartyView>(), w.ideaId)).toBe(false);
    expect((await read(w, w.cookies.ana)).recipe).toBeNull();
    // Saving nothing when there is nothing is fine too.
    expect((await put(w, w.cookies.ana, {})).status).toBe(200);
  });

  it("refuses unknown fields", async () => {
    const w = await setup();
    expect((await put(w, w.cookies.ana, { body: "x", html: "<b>" })).status).toBe(400);
  });
});

describe("recipes: belong to the dish", () => {
  it("editing the dish name leaves its recipe alone", async () => {
    const w = await setup();
    const fresh = await apiJson<PartyView>(`/parties/${w.partyId}/ideas`, {
      method: "POST",
      cookie: w.cookies.ana,
      body: { name: "Ube halaya", course: "dessert" },
    });
    const ideaId = fresh.ideas.find((idea) => idea.name === "Ube halaya")!.id;
    await put(w, w.cookies.ana, { url: "example.com/ube", body: "Stir for an hour." }, ideaId);
    const edited = await apiJson<PartyView>(`/parties/${w.partyId}/ideas/${ideaId}`, {
      method: "PATCH",
      cookie: w.cookies.ana,
      body: { name: "Ube jam", course: "dessert", note: null },
    });
    expect(hasRecipe(edited, ideaId)).toBe(true);
    const res = await siteRequest(path(w, ideaId), { cookie: w.cookies.cy });
    expect((await res.json<RecipeResponse>()).recipe).toMatchObject({ url: "https://example.com/ube", body: "Stir for an hour." });
  });

  it("the party view carries only whether there is one", async () => {
    const w = await setup();
    await put(w, w.cookies.ana, { url: "example.com/flan", body: "Long text." });
    const view = await apiJson<PartyView>(`/parties/${w.partyId}`, { cookie: w.cookies.cy });
    const idea = view.ideas.find((one) => one.id === w.ideaId)!;
    expect(idea.hasRecipe).toBe(true);
    expect(JSON.stringify(view)).not.toContain("Long text.");
  });
});

describe("recipe helpers", () => {
  it("normalise links the same way in the browser and the Worker", () => {
    expect(normaliseRecipeUrl("example.com")).toBe("https://example.com/");
    expect(normaliseRecipeUrl("//example.com/a")).toBe("https://example.com/a");
    expect(normaliseRecipeUrl("example.com:8080/a")).toBe("https://example.com:8080/a");
    expect(normaliseRecipeUrl("HTTPS://Example.com/A")).toBe("https://example.com/A");
    expect(normaliseRecipeUrl("https://user:pw@example.com/")).toBeNull();
    expect(normaliseRecipeUrl("localhost:3000")).toBeNull();
    expect(normaliseRecipeUrl("vbscript:x")).toBeNull();
    expect(normaliseRecipeUrl("https://exa mple.com")).toBeNull();
  });

  it("name the site and tidy the text", () => {
    expect(recipeSite("https://www.allrecipes.com/recipe/1")).toBe("allrecipes.com");
    expect(recipeSite("https://panlasangpinoy.com/a")).toBe("panlasangpinoy.com");
    expect(normaliseRecipeBody("  a\r\nb\rc  ")).toBe("a\nb\nc");
    expect(normaliseRecipeBody(" \n ")).toBeNull();
  });
});
