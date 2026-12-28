import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";

const NOW = 1_766_000_000_000;

// Storage is shared by all tests in a run, so every test uses its own rows.
let counter = 0;
const uid = (prefix: string) => `${prefix}-${++counter}-${crypto.randomUUID()}`;

async function tables(db: D1Database): Promise<string[]> {
  const { results } = await db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE 'd1_%' AND name NOT LIKE '_cf_%' ORDER BY name")
    .all<{ name: string }>();
  return results.map((row) => row.name);
}

function addPerson(id: string, name: string, extra: { isHost?: 0 | 1; removedAt?: number } = {}) {
  return env.PEOPLE.prepare("INSERT INTO person (id, name, is_host, removed_at, created_at) VALUES (?, ?, ?, ?, ?)")
    .bind(id, name, extra.isHost ?? 0, extra.removedAt ?? null, NOW)
    .run();
}

describe("migrations", () => {
  it("keep people and party data in separate databases", async () => {
    expect(await tables(env.PEOPLE)).toEqual(["google_account", "login", "person"]);
    expect(await tables(env.DB)).toEqual(["claim", "dish", "email_address", "email_sent", "email_setting", "kitchen", "kitchen_access", "kitchen_invite", "kitchen_item", "kitchen_member", "kitchen_pantry", "meal", "meal_got", "own_recipe", "own_recipe_ingredient", "party", "party_dish", "party_guest", "recipe", "shopping_item"]);
  });
});

describe("people schema", () => {
  it("keeps live names unique, ignoring case", async () => {
    await addPerson(uid("p"), "Ana");
    await expect(addPerson(uid("p"), "ANA")).rejects.toThrow(/UNIQUE/);
  });

  it("frees a name once its person is removed", async () => {
    await addPerson(uid("p"), "Ben", { removedAt: NOW });
    await addPerson(uid("p"), "Ben");
  });

  it("allows at most one host", async () => {
    await addPerson(uid("p"), "Host", { isHost: 1 });
    await expect(addPerson(uid("p"), "Second host", { isHost: 1 })).rejects.toThrow(/UNIQUE/);
  });

  it("starts personal links at version 1 without a token", async () => {
    const id = uid("p");
    await addPerson(id, "Cy");
    const row = await env.PEOPLE.prepare("SELECT link_version, token_hash FROM person WHERE id = ?")
      .bind(id)
      .first();
    expect(row).toEqual({ link_version: 1, token_hash: null });
  });

  it("accepts logins only for known apps", async () => {
    const personId = uid("p");
    await addPerson(personId, "Dee");
    const insert = (app: string) =>
      env.PEOPLE.prepare("INSERT INTO login (id_hash, person_id, app, created_at, last_seen_at) VALUES (?, ?, ?, ?, ?)")
        .bind(uid("h"), personId, app, NOW, NOW)
        .run();
    await insert("handa");
    await insert("regalo");
    await expect(insert("other")).rejects.toThrow(/CHECK/);
  });
});

describe("party schema", () => {
  /** A party with one dish idea; returns their ids. */
  async function setupDish() {
    const partyId = uid("party");
    const dishId = uid("dish");
    const partyDishId = uid("pd");
    await env.DB.prepare("INSERT INTO party (id, name, starts_at, lock_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)")
      .bind(partyId, "Dinner", NOW + 100, NOW + 50, NOW, NOW)
      .run();
    await env.DB.prepare("INSERT INTO dish (id, name, course, created_by, created_at) VALUES (?, ?, ?, ?, ?)")
      .bind(dishId, "Soup", "starter", "p-ana", NOW)
      .run();
    await env.DB.prepare(
      "INSERT INTO party_dish (id, party_id, dish_id, name, course, suggested_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    )
      .bind(partyDishId, partyId, dishId, "Soup", "starter", "p-ana", NOW, NOW)
      .run();
    return { partyId, partyDishId };
  }

  function claim(partyDishId: string, personId: string, endedAt: number | null = null) {
    return env.DB.prepare("INSERT INTO claim (id, party_dish_id, person_id, created_at, ended_at) VALUES (?, ?, ?, ?, ?)")
      .bind(uid("c"), partyDishId, personId, NOW, endedAt)
      .run();
  }

  it("defaults the theme to everyday", async () => {
    const { partyId } = await setupDish();
    const row = await env.DB.prepare("SELECT theme FROM party WHERE id = ?").bind(partyId).first();
    expect(row).toEqual({ theme: "everyday" });
  });

  it("stores the New Year theme", async () => {
    const { partyId } = await setupDish();
    await env.DB.prepare("UPDATE party SET theme = 'newyear' WHERE id = ?").bind(partyId).run();
    const row = await env.DB.prepare("SELECT theme FROM party WHERE id = ?").bind(partyId).first();
    expect(row).toEqual({ theme: "newyear" });
  });

  it("rejects a lock after the start", async () => {
    await expect(
      env.DB.prepare("INSERT INTO party (id, name, starts_at, lock_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)")
        .bind(uid("party"), "Late lock", NOW, NOW + 1, NOW, NOW)
        .run(),
    ).rejects.toThrow(/CHECK/);
  });

  it("rejects unknown courses", async () => {
    await expect(
      env.DB.prepare("INSERT INTO dish (id, name, course, created_by, created_at) VALUES (?, ?, ?, ?, ?)")
        .bind(uid("dish"), "Bread", "snack", "p-ana", NOW)
        .run(),
    ).rejects.toThrow(/CHECK/);
  });

  it("allows several cooks but one open claim per person and dish", async () => {
    const { partyDishId } = await setupDish();
    await claim(partyDishId, "p-ana");
    await claim(partyDishId, "p-ben");
    await expect(claim(partyDishId, "p-ana")).rejects.toThrow(/UNIQUE/);
  });

  it("allows claiming again after backing out", async () => {
    const { partyDishId } = await setupDish();
    await claim(partyDishId, "p-ana", NOW);
    await claim(partyDishId, "p-ana");
  });
});
