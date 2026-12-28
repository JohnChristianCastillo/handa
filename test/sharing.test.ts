// Sharing a kitchen through the real API: inviting, joining, leaving, and what
// people can and cannot see of each other before, during and after.

import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import type { AdminPerson, KitchenResponse, KitchenSharingResponse, OwnRecipe, OwnRecipeResponse, OwnRecipesResponse } from "../src/shared/api";
import { LIMITS } from "../src/shared/rules";
import { addPeople, adminJson, adminRequest, apiJson, loginAs, siteRequest } from "./helpers";

interface Cook {
  person: AdminPerson;
  cookie: string;
}

async function cook(name: string): Promise<Cook> {
  const [person] = await addPeople(name);
  await adminJson(`/people/${person!.id}/kitchen`, { method: "PUT" });
  const one = { person: person!, cookie: await loginAs(person!) };
  await view(one);
  return one;
}

const view = (who: Cook) => apiJson<KitchenResponse>("/kitchen", { cookie: who.cookie });
const sharing = (who: Cook) => apiJson<KitchenSharingResponse>("/kitchen/sharing", { cookie: who.cookie });
const write = (who: Cook, method: string, path: string, body?: unknown) =>
  apiJson<KitchenResponse>(`/kitchen${path}`, { method, cookie: who.cookie, body });

/** "ok", or why not: "409 still_sharing". */
async function attempt(who: Cook, method: string, path: string): Promise<string> {
  const res = await siteRequest(`/api/kitchen/sharing${path}`, { method, cookie: who.cookie, body: method === "PUT" ? {} : undefined });
  return res.ok ? "ok" : `${res.status} ${(await res.json<{ error: string }>()).error}`;
}
const invite = (owner: Cook, who: Cook) => attempt(owner, "PUT", `/invites/${who.person.id}`);
const takeBack = (owner: Cook, who: Cook) => attempt(owner, "DELETE", `/invites/${who.person.id}`);
const join = (who: Cook, owner: Cook) => attempt(who, "PUT", `/invited-by/${owner.person.id}`);
const decline = (who: Cook, owner: Cook) => attempt(who, "DELETE", `/invited-by/${owner.person.id}`);
const end = (by: Cook, who: Cook) => attempt(by, "DELETE", `/people/${who.person.id}`);

async function share(owner: Cook, ...others: Cook[]): Promise<void> {
  for (const other of others) {
    expect(await invite(owner, other)).toBe("ok");
    expect(await join(other, owner)).toBe("ok");
  }
}

const ids = (people: { id: string }[]) => people.map((person) => person.id).sort();
const idsOf = (...cooks: Cook[]) => ids(cooks.map((one) => one.person));
const usedBy = async (who: Cook) => ids((await view(who)).people);
const itemNames = async (who: Cook) => (await view(who)).items.map((item) => item.name);

async function addRecipe(who: Cook, name = "Adobo"): Promise<OwnRecipe> {
  const body = { name, course: "main", ingredients: [{ name: "Onions", amount: "2" }] };
  return (await apiJson<OwnRecipeResponse>("/recipes", { method: "POST", cookie: who.cookie, body })).recipe;
}
const readStatus = async (who: Cook, recipe: OwnRecipe) => (await siteRequest(`/api/recipes/${recipe.id}`, { cookie: who.cookie })).status;
const listed = async (who: Cook) => (await apiJson<OwnRecipesResponse>("/recipes", { cookie: who.cookie })).recipes.map((recipe) => recipe.id);

describe("inviting", () => {
  it("shows the invitation to the invited person only, and can be taken back or declined", async () => {
    const [ana, ben, cas] = [await cook("Ana"), await cook("Ben"), await cook("Cas")];
    expect(ids((await sharing(ana)).others)).toEqual(expect.arrayContaining(idsOf(ben, cas)));
    expect(ids((await sharing(ana)).others)).not.toContain(ana.person.id);

    expect([await invite(ana, ben), await invite(ana, ben)]).toEqual(["ok", "ok"]);
    const after = await sharing(ana);
    expect(ids(after.waiting)).toEqual(idsOf(ben));
    expect(ids(after.others)).not.toContain(ben.person.id);
    expect((await view(ben)).invitedBy).toEqual([{ id: ana.person.id, name: ana.person.name }]);
    expect((await view(cas)).invitedBy).toEqual([]);
    expect(await usedBy(ben)).toEqual(idsOf(ben));

    expect(await takeBack(ana, ben)).toBe("ok");
    expect((await view(ben)).invitedBy).toEqual([]);
    expect(await join(ben, ana)).toBe("404 not_found");

    await invite(ana, ben);
    expect(await decline(ben, ana)).toBe("ok");
    expect((await sharing(ana)).waiting).toEqual([]);
    expect(await join(ben, ana)).toBe("404 not_found");
  });

  it("is only for people with Kitchen, and nobody joins uninvited", async () => {
    const [ana, ben] = [await cook("Ana"), await cook("Ben")];
    const [plain] = await addPeople("Plain");
    const without = { person: plain!, cookie: await loginAs(plain!) };
    expect(await invite(ana, without)).toBe("404 not_found");
    expect(await invite(ana, ana)).toBe("404 not_found");
    expect(ids((await sharing(ana)).others)).not.toContain(plain!.id);
    for (const [method, path] of [["GET", ""], ["PUT", "/invites/x"], ["PUT", "/invited-by/x"], ["DELETE", "/people/x"]] as const) {
      expect(await attempt(without, method, path)).toBe("404 not_found");
    }
    expect(await join(ben, ana)).toBe("404 not_found");
    expect(await usedBy(ben)).toEqual(idsOf(ben));
  });

  it("holds 6 people, invitations included", async () => {
    const ana = await cook("Ana");
    const guests: Cook[] = [];
    for (let i = 0; i < LIMITS.peoplePerKitchen; i++) guests.push(await cook(`Guest${i}`));
    const answers = await Promise.all(guests.map((guest) => invite(ana, guest)));
    expect(answers.filter((answer) => answer === "ok")).toHaveLength(LIMITS.peoplePerKitchen - 1);
    expect(answers.filter((answer) => answer === "409 kitchen_full")).toHaveLength(1);
  });
});

describe("a shared kitchen", () => {
  it("is one list for both; leaving brings the own list back", async () => {
    const [ana, ben] = [await cook("Ana"), await cook("Ben")];
    await write(ana, "POST", "/items", { name: "Milk" });
    await write(ben, "POST", "/items", { name: "Tea" });
    await share(ana, ben);

    expect(await usedBy(ana)).toEqual(idsOf(ana, ben));
    expect(await view(ben)).toMatchObject({ ownerId: ana.person.id, invitedBy: [], items: [{ name: "Milk" }] });
    const milk = (await view(ben)).items[0]!;
    await write(ben, "PUT", "/got", { marks: [{ itemId: milk.id, got: true }] });
    await write(ben, "POST", "/items", { name: "Bread" });
    expect((await view(ana)).items).toMatchObject([
      { name: "Milk", gotBy: { id: ben.person.id } },
      { name: "Bread", addedBy: { id: ben.person.id } },
    ]);

    expect(await end(ben, ben)).toBe("ok");
    expect(await itemNames(ben)).toEqual(["Tea"]);
    expect(await itemNames(ana)).toEqual(["Milk", "Bread"]);
    expect(await usedBy(ana)).toEqual(idsOf(ana));
    expect(await end(ben, ben)).toBe("404 not_found");
    expect(await join(ben, ana)).toBe("404 not_found");
  });

  it("only its owner invites and removes", async () => {
    const [ana, ben, cas, dan] = [await cook("Ana"), await cook("Ben"), await cook("Cas"), await cook("Dan")];
    await share(ana, ben, cas);
    expect(await invite(ben, dan)).toBe("409 not_owner");
    expect(await sharing(ben)).toEqual({ waiting: [], others: [] });
    expect([await end(ben, cas), await end(dan, ben), await end(ben, ana), await end(ana, ana)]).toEqual(Array(4).fill("404 not_found"));
    expect(await usedBy(ana)).toEqual(idsOf(ana, ben, cas));
    expect(await end(ana, cas)).toBe("ok");
    expect(await usedBy(cas)).toEqual(idsOf(cas));
    expect(await usedBy(ben)).toEqual(idsOf(ana, ben));
  });

  it("opens private recipes to each other until someone leaves; meals keep their names", async () => {
    const [ana, ben, cas] = [await cook("Ana"), await cook("Ben"), await cook("Cas")];
    const [anas, bens] = [await addRecipe(ana, "Adobo"), await addRecipe(ben, "Bibingka")];
    expect([await readStatus(ben, anas), await readStatus(ana, bens)]).toEqual([404, 404]);
    await share(ana, ben);

    expect([await readStatus(ben, anas), await readStatus(ana, bens), await readStatus(cas, anas)]).toEqual([200, 200, 404]);
    expect(await listed(ana)).toEqual(expect.arrayContaining([anas.id, bens.id]));
    expect(await listed(cas)).not.toContain(anas.id);
    const edit = await siteRequest(`/api/recipes/${anas.id}`, { method: "PATCH", cookie: ben.cookie, body: { updatedAt: anas.updatedAt, name: "x" } });
    expect(edit.status).toBe(403);
    // Either of them puts either recipe on the list.
    await write(ana, "PUT", `/recipes/${bens.id}`);
    expect((await write(ben, "PUT", `/recipes/${anas.id}`)).meals.map((meal) => [meal.name, meal.ingredients.length])).toEqual([
      ["Bibingka", 1],
      ["Adobo", 1],
    ]);

    await end(ana, ben);
    expect([await readStatus(ben, anas), await readStatus(ana, bens)]).toEqual([404, 404]);
    expect(await listed(ana)).not.toContain(bens.id);
    expect(await listed(ben)).not.toContain(anas.id);
    expect((await view(ana)).meals).toMatchObject([
      { name: "Bibingka", recipeId: null, ingredients: [] },
      { name: "Adobo", recipeId: anas.id },
    ]);
  });
});

describe("one kitchen at a time", () => {
  it("crossing invitations: only one of the two joins", async () => {
    const [ana, ben] = [await cook("Ana"), await cook("Ben")];
    await invite(ana, ben);
    await invite(ben, ana);
    const answers = await Promise.all([join(ben, ana), join(ana, ben)]);
    expect(answers.filter((answer) => answer === "ok")).toHaveLength(1);
    expect([await usedBy(ana), await usedBy(ben)]).toEqual([idsOf(ana, ben), idsOf(ana, ben)]);
    expect((await view(ana)).ownerId).toBe((await view(ben)).ownerId);
    // Nothing is left over that could be accepted later.
    expect([(await view(ana)).invitedBy, (await view(ben)).invitedBy]).toEqual([[], []]);
  });

  it("nobody joins someone who joined another kitchen", async () => {
    const [ana, ben, cas] = [await cook("Ana"), await cook("Ben"), await cook("Cas")];
    await invite(ben, cas);
    await share(ana, ben);
    expect((await view(cas)).invitedBy).toEqual([]);
    expect(await join(cas, ben)).toBe("404 not_found");
    expect(await usedBy(cas)).toEqual(idsOf(cas));
  });

  it("a chain of joins at the same moment never puts anyone in a kitchen without its owner", async () => {
    const [ana, ben, cas] = [await cook("Ana"), await cook("Ben"), await cook("Cas")];
    await invite(ana, ben);
    await invite(ben, cas);
    const answers = await Promise.all([join(cas, ben), join(ben, ana)]);
    expect(answers.filter((answer) => answer === "ok")).toHaveLength(1);
    for (const one of [ana, ben, cas]) {
      const { people, ownerId } = await view(one);
      expect(ids(people)).toEqual(expect.arrayContaining([one.person.id, ownerId]));
    }
  });

  it("refuses with the reason, and joining twice is fine", async () => {
    const [ana, ben, cas] = [await cook("Ana"), await cook("Ben"), await cook("Cas")];
    await invite(ana, ben);
    await invite(cas, ben);
    await invite(cas, ana);
    expect(await Promise.all([join(ben, ana), join(ben, ana)])).toEqual(["ok", "ok"]);
    expect(await join(ben, cas)).toBe("409 already_joined");
    expect(await join(ana, cas)).toBe("409 still_sharing");
    await end(ana, ben);
    expect(await join(ana, cas)).toBe("ok");
  });
});

describe("losing Kitchen or being removed", () => {
  const ways = {
    "switching Kitchen off": (who: Cook) => adminRequest(`/people/${who.person.id}/kitchen`, { method: "DELETE" }),
    "removing the person": (who: Cook) => adminRequest(`/people/${who.person.id}`, { method: "DELETE" }),
  };
  for (const [name, lose] of Object.entries(ways)) {
    it(`${name} ends it for a member and for an owner, invitations included`, async () => {
      const [ana, ben, cas, dan] = [await cook("Ana"), await cook("Ben"), await cook("Cas"), await cook("Dan")];
      await share(ana, ben, cas);
      await invite(ana, dan);
      await invite(dan, ana);
      expect((await lose(ben)).ok).toBe(true);
      expect(await usedBy(ana)).toEqual(idsOf(ana, cas));
      expect((await lose(ana)).ok).toBe(true);
      expect(await view(cas)).toMatchObject({ ownerId: cas.person.id, people: [{ id: cas.person.id }] });
      expect((await view(dan)).invitedBy).toEqual([]);
      expect((await sharing(dan)).waiting).toEqual([]);
      const left = await env.DB.prepare("SELECT COUNT(*) AS n FROM kitchen_member WHERE person_id IN (?1, ?2, ?3)")
        .bind(ana.person.id, ben.person.id, cas.person.id)
        .first("n");
      expect(left).toBe(0);
    });
  }

  it("Kitchen on again starts in the own kitchen", async () => {
    const [ana, ben] = [await cook("Ana"), await cook("Ben")];
    await share(ana, ben);
    await adminJson(`/people/${ben.person.id}/kitchen`, { method: "DELETE" });
    await adminJson(`/people/${ben.person.id}/kitchen`, { method: "PUT" });
    expect(await usedBy(ben)).toEqual(idsOf(ben));
  });
});

describe("the admin pages", () => {
  it("show nothing about who shares a kitchen", async () => {
    const [ana, ben] = [await cook("Ana"), await cook("Ben")];
    const people = async () => {
      const all = (await adminJson<{ people: AdminPerson[] }>("/people")).people;
      return all.filter((person) => [ana.person.id, ben.person.id].includes(person.id));
    };
    const before = await people();
    await invite(ana, ben);
    expect(await people()).toEqual(before);
    await join(ben, ana);
    expect(await people()).toEqual(before);
  });
});
