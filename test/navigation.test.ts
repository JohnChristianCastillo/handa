import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import type { AdminPerson, OwnRecipesResponse, ParticipantPartyResponse, Visitor } from "../src/shared/api";
import { areaPath, areasOf, firstLetter, rememberedVisitor, rememberVisitor } from "../src/client/lib/visitor";
import accountPage from "../src/client/pages/AccountPage.tsx?raw";
import googlePages from "../src/client/pages/Google.tsx?raw";
import kitchenPages from "../src/client/pages/Kitchen.tsx?raw";
import homePage from "../src/client/pages/HomePage.tsx?raw";
import partyPage from "../src/client/pages/PartyPage.tsx?raw";
import recipePage from "../src/client/pages/RecipePage.tsx?raw";
import recipesPage from "../src/client/pages/RecipesPage.tsx?raw";
import { ADMIN_EMAIL, addPeople, adminJson, createParty, loginAs, ORIGIN, testApp } from "./helpers";

const SECOND_ADMIN = "second-admin@example.com";
const ADMIN_LIST = ` ${ADMIN_EMAIL} , Second-Admin@Example.com`;

/** Connects Google. Their personal link stops working then, so log in first. */
async function connect(person: AdminPerson, email: string): Promise<void> {
  await env.PEOPLE.prepare("INSERT INTO google_account (person_id, sub, email, connected_at) VALUES (?, ?, ?, 1)")
    .bind(person.id, `sub-${person.id}`, email)
    .run();
}

async function get<T>(path: string, cookie: string, vars: Partial<Env> = {}): Promise<{ data: T; text: string }> {
  const res = await testApp.request(`${ORIGIN}/api${path}`, { headers: { Cookie: cookie } }, { ...env, ADMIN_EMAILS: ADMIN_LIST, ...vars });
  expect(res.status).toBe(200);
  const text = await res.text();
  return { data: JSON.parse(text) as T, text };
}

async function isAdmin(cookie: string, vars: Partial<Env> = {}): Promise<boolean> {
  return (await get<Visitor>("/me", cookie, vars)).data.isAdmin;
}

describe("the way to the admin pages", () => {
  it("shows for a connected admin address, whatever its capitals", async () => {
    const [first, second] = await addPeople("First", "Second");
    const [firstCookie, secondCookie] = [await loginAs(first!), await loginAs(second!)];
    await connect(first!, ADMIN_EMAIL);
    await connect(second!, "SECOND-admin@example.com");
    expect(await isAdmin(firstCookie)).toBe(true);
    expect(await isAdmin(secondCookie)).toBe(true);
  });

  it("does not show for another address, without Google, or with an empty list", async () => {
    const [other, none, admin] = await addPeople("Other", "None", "Admin");
    const cookies = await Promise.all([other!, none!, admin!].map(loginAs));
    await connect(other!, "other@example.com");
    await connect(admin!, SECOND_ADMIN);
    expect(await isAdmin(cookies[0]!)).toBe(false);
    expect(await isAdmin(cookies[1]!)).toBe(false);
    expect(await isAdmin(cookies[2]!, { ADMIN_EMAILS: "" })).toBe(false);
  });

  it("counts 'This is me' only in local development", async () => {
    const [host, guest] = await addPeople("Host", "Guest");
    await adminJson(`/people/${host!.id}/me`, { method: "POST" });
    const [hostCookie, guestCookie] = [await loginAs(host!), await loginAs(guest!)];
    expect(await isAdmin(hostCookie)).toBe(false);
    expect(await isAdmin(hostCookie, { ENVIRONMENT: "development" })).toBe(true);
    expect(await isAdmin(guestCookie, { ENVIRONMENT: "development" })).toBe(false);
  });

  it("is in the party and recipe answers too, and the list of admins is in none", async () => {
    const [person] = await addPeople("Person");
    const cookie = await loginAs(person!);
    await connect(person!, ADMIN_EMAIL);
    await adminJson(`/people/${person!.id}/kitchen`, { method: "PUT" });
    const { party } = await createParty({ guests: [person!] });

    const me = await get<Visitor>("/me", cookie);
    const view = await get<ParticipantPartyResponse>(`/parties/${party.id}`, cookie);
    const recipes = await get<OwnRecipesResponse>("/recipes", cookie);
    for (const { data, text } of [me, view, recipes]) {
      expect(data).toMatchObject({ me: { id: person!.id }, kitchen: true, kitchenTheme: "everyday", isAdmin: true });
      expect(text.toLowerCase()).not.toContain(SECOND_ADMIN);
    }
    // My own address is only on my account.
    for (const { text } of [view, recipes]) expect(text).not.toContain(ADMIN_EMAIL);
  });
});

describe("areas", () => {
  it("are Parties for everyone, with Kitchen and Admin when they have them", () => {
    expect(areasOf({ kitchen: false, isAdmin: false })).toEqual(["parties"]);
    expect(areasOf({ kitchen: true, isAdmin: false })).toEqual(["kitchen", "parties"]);
    expect(areasOf({ kitchen: true, isAdmin: true })).toEqual(["kitchen", "parties", "admin"]);
    expect(areaPath("kitchen", { kitchen: true })).toBe("/calendar");
    expect(areaPath("parties", { kitchen: true })).toBe("/parties");
    expect(areaPath("parties", { kitchen: false })).toBe("/");
  });

  it("remembers only someone with a switch", () => {
    const me = { id: "a", name: "Anna" };
    rememberVisitor({ me, kitchen: true, kitchenTheme: "everyday", isAdmin: false });
    expect(rememberedVisitor()?.me).toBe(me);
    rememberVisitor({ me, kitchen: false, kitchenTheme: "everyday", isAdmin: false });
    expect(rememberedVisitor()).toBeNull();
  });

  it("puts the first letter on the plate", () => {
    expect(["rosa", " élodie", ""].map(firstLetter)).toEqual(["R", "É", ""]);
  });
});

describe("the signed-out page", () => {
  it.each(Object.entries({ accountPage, googlePages, homePage, kitchenPages, partyPage, recipePage, recipesPage }))(
    "has no area switch: %s passes no visitor",
    (_name, source) => {
      const before = source.split("<SignedOut />").slice(0, -1);
      expect(before.length).toBeGreaterThan(0);
      for (const part of before) {
        const shell = part.slice(part.lastIndexOf("<Shell"));
        expect(shell).toMatch(/^<Shell visitor=\{(null|signedOut \? null : undefined)\}>/);
      }
    },
  );
});
