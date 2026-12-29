import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import type { AdminPerson, KitchenResponse, MeResponse, OwnRecipesResponse } from "../src/shared/api";
import { KITCHEN_THEMES, LIMITS, type KitchenTheme } from "../src/shared/rules";
import { setKitchenTheme } from "../src/worker/store/kitchen";
import { addPeople, adminJson, adminRequest, apiJson, createParty, HOUR, loginAs, siteRequest } from "./helpers";

async function withKitchen(name: string): Promise<{ person: AdminPerson; cookie: string }> {
  const [person] = await addPeople(name);
  await adminJson(`/people/${person!.id}/kitchen`, { method: "PUT" });
  return { person: person!, cookie: await loginAs(person!) };
}

const pick = (cookie: string | null, theme: unknown) => siteRequest("/api/me/kitchen-theme", { method: "PUT", cookie, body: { theme } });
const look = async (cookie: string) => (await apiJson<MeResponse>("/me", { cookie })).kitchenTheme;
/** Other looks than the standard one, again and again. */
const nth = (index: number): KitchenTheme => KITCHEN_THEMES[1 + (index % 2)]!;

describe("the look of a kitchen", () => {
  it("is the standard one until someone picks another, and then the same on every kitchen page", async () => {
    const { cookie } = await withKitchen("Ana");
    expect(await look(cookie)).toBe("everyday");
    for (const theme of KITCHEN_THEMES) {
      const res = await pick(cookie, theme);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ theme });
      expect(await look(cookie)).toBe(theme);
      expect((await apiJson<KitchenResponse>("/kitchen", { cookie })).kitchenTheme).toBe(theme);
      expect((await apiJson<OwnRecipesResponse>("/recipes", { cookie })).kitchenTheme).toBe(theme);
    }
  });

  it("is everyone's own, also in a shared kitchen", async () => {
    const ana = await withKitchen("Ana");
    const ben = await withKitchen("Ben");
    await apiJson("/kitchen", { cookie: ana.cookie });
    await env.DB.prepare("INSERT INTO kitchen_member (kitchen_id, person_id, joined_at) SELECT id, ?2, 1 FROM kitchen WHERE owner_id = ?1").bind(ana.person.id, ben.person.id).run();
    await pick(ana.cookie, "rustic");
    await pick(ben.cookie, "bistro");
    const [forAna, forBen] = [await apiJson<KitchenResponse>("/kitchen", { cookie: ana.cookie }), await apiJson<KitchenResponse>("/kitchen", { cookie: ben.cookie })];
    expect(forBen.ownerId).toBe(forAna.ownerId);
    expect([forAna.kitchenTheme, forBen.kitchenTheme]).toEqual(["rustic", "bistro"]);
  });

  it("needs a login, a kitchen and a look for kitchens", async () => {
    const { cookie } = await withKitchen("Ana");
    expect((await pick(null, "rustic")).status).toBe(401);
    for (const theme of ["fiesta", "christmas", "", null, 1]) expect((await pick(cookie, theme)).status, String(theme)).toBe(400);
    const [ben] = await addPeople("Ben");
    expect((await pick(await loginAs(ben!), "rustic")).status).toBe(404);
  });

  it("comes back when Kitchen is switched off and on", async () => {
    const { person, cookie } = await withKitchen("Ana");
    await pick(cookie, "lola");
    await adminJson(`/people/${person.id}/kitchen`, { method: "DELETE" });
    expect(await look(cookie)).toBe("everyday");
    expect((await pick(cookie, "rustic")).status).toBe(404);
    await adminJson(`/people/${person.id}/kitchen`, { method: "PUT" });
    expect(await look(cookie)).toBe("lola");
  });

  it("is never the theme of a party", async () => {
    const { party } = await createParty();
    for (const theme of KITCHEN_THEMES.slice(1)) {
      expect((await adminRequest(`/parties/${party.id}`, { method: "PATCH", body: { theme } })).status).toBe(400);
    }
  });
});

describe("changing the look often", () => {
  const MOST = LIMITS.kitchenThemesPerHour;

  it("stops after a number of changes, and picking the same one never counts", async () => {
    const { cookie } = await withKitchen("Ana");
    for (let i = 0; i < MOST; i++) {
      expect((await pick(cookie, nth(i))).status).toBe(200);
      expect((await pick(cookie, nth(i))).status).toBe(200);
    }
    const res = await pick(cookie, nth(MOST));
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ error: "too_many_changes" });
    expect(await look(cookie)).toBe(nth(MOST - 1));
    expect((await pick(cookie, nth(MOST - 1))).status).toBe(200);
  });

  it("starts again an hour after the first change", async () => {
    const { person } = await withKitchen("Ana");
    const start = Date.now();
    for (let i = 0; i < MOST; i++) expect(await setKitchenTheme(env.DB, person.id, nth(i), start + i, false)).toBeNull();
    expect(await setKitchenTheme(env.DB, person.id, nth(MOST), start + HOUR - 1, false)).toBe("too_many_changes");
    expect(await setKitchenTheme(env.DB, person.id, nth(MOST), start + HOUR, false)).toBeNull();
    for (let i = 1; i < MOST; i++) expect(await setKitchenTheme(env.DB, person.id, nth(MOST + i), start + HOUR + i, false)).toBeNull();
    expect(await setKitchenTheme(env.DB, person.id, nth(MOST * 2), start + HOUR + MOST, false)).toBe("too_many_changes");
  });

  it("has no limit for an admin", async () => {
    const { person, cookie } = await withKitchen("John");
    await env.PEOPLE.prepare("INSERT INTO google_account (sub, person_id, email, connected_at) VALUES (?, ?, ?, 1)")
      .bind(`sub-${person.id}`, person.id, env.ADMIN_EMAILS.split(",")[0]!.trim())
      .run();
    for (let i = 0; i < MOST + 5; i++) expect((await pick(cookie, nth(i))).status).toBe(200);
    await env.PEOPLE.prepare("DELETE FROM google_account WHERE person_id = ?").bind(person.id).run();
  });
});
