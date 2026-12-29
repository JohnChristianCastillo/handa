// The meal calendar: weeks and titles in the browser, and days, meals and
// parties through the real API.

import { env } from "cloudflare:test";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AdminPerson, KitchenCalendarResponse, KitchenDayResponse, KitchenResponse, OwnRecipe, OwnRecipeResponse } from "../src/shared/api";
import { addDays, brusselsParts, mondayOf } from "../src/shared/dates";
import { LIMITS, type RecipeLevel } from "../src/shared/rules";
import { arrowStep, canMoveTo, daysToChoose, describeDay, formatDay, formatMonth, formatWeek, groupByTitle, monthOf, nextMonth, previousMonth, titleChoices, weekOf } from "../src/client/lib/calendar";
import { kitchenOf } from "../src/worker/store/meals";
import { addPeople, adminJson, apiJson, createParty, loginAs, setGuests, siteRequest } from "./helpers";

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
const write = (who: Cook, method: string, path: string, body?: unknown) =>
  apiJson<KitchenResponse>(`/kitchen${path}`, { method, cookie: who.cookie, body });
const calendar = (who: Cook, from: string, to = from) => apiJson<KitchenCalendarResponse>(`/kitchen/calendar?from=${from}&to=${to}`, { cookie: who.cookie });
const dayOf = (who: Cook, day: string) => apiJson<KitchenDayResponse>(`/kitchen/days/${day}`, { cookie: who.cookie });

async function refused(who: Cook | null, method: string, path: string, body?: unknown): Promise<string> {
  const res = await siteRequest(`/api/kitchen${path}`, { method, cookie: who?.cookie, body });
  return `${res.status} ${(await res.json<{ error: string }>()).error}`;
}

async function addRecipe(who: Cook, level: RecipeLevel = "me"): Promise<OwnRecipe> {
  const body = { name: "Adobo", course: "main", url: "https://example.com/adobo", body: "Simmer.", ingredients: [{ name: "Onions", amount: "2" }] };
  const { recipe } = await apiJson<OwnRecipeResponse>("/recipes", { method: "POST", cookie: who.cookie, body });
  if (level !== "me") await apiJson(`/recipes/${recipe.id}/shared`, { method: "PUT", cookie: who.cookie, body: { with: level } });
  return recipe;
}

async function share(owner: Cook, other: Cook): Promise<void> {
  await write(owner, "PUT", `/sharing/invites/${other.person.id}`, {});
  await write(other, "PUT", `/sharing/invited-by/${owner.person.id}`, {});
}

const today = () => brusselsParts(Date.now()).date;

afterEach(() => vi.useRealTimers());

describe("weeks", () => {
  it("run from Monday to Sunday, also around New Year", () => {
    const newYear = ["2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02", "2027-01-03"];
    for (const day of newYear) expect(weekOf(day)).toEqual(newYear);
    expect(mondayOf("2027-01-04")).toBe("2027-01-04");
    expect(formatWeek(newYear, "2026-12-29")).toBe("28 December to 3 January");
    expect(formatWeek(weekOf("2027-01-04"), "2026-12-29")).toBe("4 to 10 January 2027");
    expect([formatDay("2026-12-31", "2026-12-29"), formatDay("2027-01-01", "2026-12-29")]).toEqual(["Thursday 31 December", "Friday 1 January 2027"]);
  });

  it("have seven different days when summer time starts and ends", () => {
    for (const sunday of ["2027-03-28", "2027-10-31"]) {
      const days = weekOf(sunday);
      expect(new Set(days).size).toBe(7);
      expect(days.at(-1)).toBe(sunday);
      expect(weekOf(addDays(sunday, 1))[0]).toBe(addDays(sunday, 1));
    }
    // 01:59 is followed by 03:00 on the same day, and 23:59 by the next one.
    expect(brusselsParts(Date.parse("2027-03-28T01:00:00Z"))).toEqual({ date: "2027-03-28", time: "03:00" });
    expect(brusselsParts(Date.parse("2027-03-28T22:00:00Z"))).toEqual({ date: "2027-03-29", time: "00:00" });
  });
});

describe("months", () => {
  it("are whole weeks from Monday: 4, 5 or 6 of them", () => {
    const rows = (day: string) => monthOf(day).days.length / 7;
    expect(["2027-02-14", "2026-12-29", "2027-05-31"].map(rows)).toEqual([4, 5, 6]);
    const december = monthOf("2026-12-29");
    expect([december.first, december.days[0], december.days.at(-1)]).toEqual(["2026-12-01", "2026-11-30", "2027-01-03"]);
  });

  it("follow each other, also around New Year and short months, and fit in one calendar request", () => {
    let first = "2023-12-01";
    for (let index = 0; index < 60; index++) {
      const next = nextMonth(first);
      const month = Number(first.slice(5, 7));
      expect(next).toBe(month === 12 ? `${Number(first.slice(0, 4)) + 1}-01-01` : `${first.slice(0, 4)}-${String(month + 1).padStart(2, "0")}-01`);
      expect(previousMonth(next)).toBe(first);
      const { days } = monthOf(first);
      expect(new Set(days).size).toBe(days.length);
      expect(days).toContain(addDays(next, -1));
      expect(days.length).toBeLessThanOrEqual(LIMITS.calendarDays);
      first = next;
    }
  });

  it("say the year only when it is another one", () => {
    expect([formatMonth("2026-12-01", "2026-12-29"), formatMonth("2027-01-01", "2026-12-29")]).toEqual(["December", "January 2027"]);
  });

  it("tell screen readers the date and what is planned", () => {
    const [today, party, meals] = ["2026-12-29", [{ name: "Reunion" }], [{ name: "Adobo" }, { name: "Leche flan" }]];
    expect(describeDay(today, today, party, meals)).toBe("Today, Tuesday 29 December: Party Reunion, Adobo, Leche flan");
    expect(describeDay("2026-12-30", today, [], [])).toBe("Wednesday 30 December: nothing planned");
  });

  it("move by a day or a week with the arrow keys", () => {
    expect(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Enter"].map(arrowStep)).toEqual([-1, 1, -7, 7, null]);
  });
});

describe("choosing", () => {
  it("offers 14 days from today, without the one it is on", () => {
    expect(daysToChoose("2026-12-29", null)).toHaveLength(14);
    expect(daysToChoose("2026-12-29", null)[0]).toEqual({ day: "2026-12-29", label: "Today" });
    const days = daysToChoose("2026-12-29", "2026-12-30").map((one) => one.day);
    expect(days).toHaveLength(13);
    expect(days).not.toContain("2026-12-30");
    expect(days.at(-1)).toBe("2027-01-11");
  });

  it("takes a typed date within a year", () => {
    expect(["2027-06-01", "2026-06-01", "", "0027-01-01", "2028-06-01"].map((day) => canMoveTo(day, "2026-12-29"))).toEqual([true, true, false, false, false]);
  });

  it("puts meals without a title first, then the fixed titles, then own ones by name", () => {
    const meals = ["Potluck", "dessert", null, "Lunch", "Brunch", "Dessert", null].map((title, index) => ({ title, index }));
    expect(groupByTitle(meals).map((group) => [group.title, group.meals.map((meal) => meal.index)])).toEqual([
      [null, [2, 6]],
      ["Lunch", [3]],
      ["Dessert", [1, 5]],
      ["Brunch", [4]],
      ["Potluck", [0]],
    ]);
  });

  it("offers the fixed titles and six own ones as buttons, and suggests the rest", () => {
    const fixed = ["Breakfast", "Lunch", "Dinner", "Snack", "Dessert"];
    expect(titleChoices(["Brunch", "brunch", "dinner"])).toEqual({ buttons: [...fixed, "Brunch"], rest: [] });
    expect(titleChoices(["A", "B", "C", "D", "E", "F", "G", "H"])).toEqual({ buttons: [...fixed, "A", "B", "C", "D", "E", "F"], rest: ["G", "H"] });
  });
});

describe("planning", () => {
  it("adds a recipe on several days, or only a name, and remembers titles", async () => {
    const ana = await cook("Ana");
    const recipe = await addRecipe(ana);
    const [first, second] = [today(), addDays(today(), 1)];
    await write(ana, "POST", "/meals", { recipeId: recipe.id, day: first, scale: "2", title: " Brunch " });
    await write(ana, "POST", "/meals", { recipeId: recipe.id, day: second });
    const { meals } = await write(ana, "POST", "/meals", { name: "Leftovers", day: second, title: "" });
    expect(meals).toMatchObject([
      { name: "Adobo", recipeId: recipe.id, day: first, scale: "2", title: "Brunch", ingredients: [{ name: "Onions" }] },
      { name: "Adobo", day: second, scale: "1", title: null },
      { name: "Leftovers", recipeId: null, day: second, title: null, ingredients: [] },
    ]);
    const week = await calendar(ana, first, second);
    expect(week.meals.map((meal) => meal.id)).toEqual(meals.map((meal) => meal.id));
    expect(week.titles).toEqual(["Brunch"]);
    expect((await calendar(ana, first)).meals).toHaveLength(1);
  });

  it("refuses what does not exist or cannot be read", async () => {
    const [ana, ben] = [await cook("Ana"), await cook("Ben")];
    const recipe = await addRecipe(ben);
    const day = today();
    for (const body of [{ day }, { name: "x" }, { name: " ", day }, { name: "x", day: "2027-02-29" }, { name: "x", recipeId: "y", day }, { name: "x", day, title: "x".repeat(31) }]) {
      expect(await refused(ana, "POST", "/meals", body)).toBe("400 invalid_input");
    }
    expect(await refused(ana, "POST", "/meals", { recipeId: recipe.id, day })).toBe("404 not_found");
    expect(await refused(null, "GET", `/calendar?from=${day}&to=${day}`)).toBe("401 not_logged_in");
  });

  it("holds 100 meals from today on, and as many on a day in the past", async () => {
    const ana = await cook("Ana");
    const kitchen = await kitchenOf(env.DB, ana.person.id, 1);
    const [past, next] = [addDays(today(), -3), addDays(today(), 1)];
    const fill = (day: string, count: number) =>
      env.DB.batch(
        Array.from({ length: count }, () =>
          env.DB.prepare("INSERT INTO meal (id, kitchen_id, name, day, added_by, created_at, updated_at) VALUES (?, ?, 'Soup', ?, 'x', 1, 1)").bind(crypto.randomUUID(), kitchen, day),
        ),
      );
    await fill(next, LIMITS.mealsPerKitchen);
    await fill(past, LIMITS.mealsPerKitchen - 1);
    const recipe = await addRecipe(ana);
    expect(await refused(ana, "POST", "/meals", { recipeId: recipe.id, day: today() })).toBe("409 too_many_meals");
    await write(ana, "POST", "/meals", { name: "Soup", day: past });
    expect(await refused(ana, "POST", "/meals", { name: "Soup", day: past })).toBe("409 too_many_meals");
  });

  it("keeps the ticks when a meal gets a day", async () => {
    const ana = await cook("Ana");
    const recipe = await addRecipe(ana);
    const meal = (await write(ana, "PUT", `/recipes/${recipe.id}`, {})).meals[0]!;
    await write(ana, "PUT", "/got", { marks: [{ mealId: meal.id, ingredientId: recipe.ingredients[0]!.id, got: true }] });
    const { meals } = await write(ana, "PATCH", `/meals/${meal.id}`, { day: addDays(today(), 2) });
    expect(meals[0]!.ingredients[0]!.gotBy).toMatchObject({ id: ana.person.id });
  });

  it("sets, changes and removes the title of a ticked recipe that got a day, until it is done", async () => {
    const ana = await cook("Ana");
    const day = today();
    const { id } = (await write(ana, "PUT", `/recipes/${(await addRecipe(ana)).id}`, {})).meals[0]!;
    await write(ana, "PATCH", `/meals/${id}`, { day });
    for (const [sent, title] of [["Dinner", "Dinner"], ["Brunch", "Brunch"], ["", null]] as const) {
      await write(ana, "PATCH", `/meals/${id}`, { title: sent });
      const answer = await calendar(ana, day);
      expect(answer.meals).toMatchObject([{ id, day, title }]);
      expect(answer.titles).toEqual(title ? [title] : []);
    }
    await write(ana, "PUT", `/meals/${id}/done`, {});
    expect(await refused(ana, "PATCH", `/meals/${id}`, { title: "Lunch" })).toBe("404 not_found");
  });

  it("answers at most 45 days", async () => {
    const ana = await cook("Ana");
    expect((await calendar(ana, "2026-12-28", addDays("2026-12-28", 44))).meals).toEqual([]);
    for (const query of [`from=2026-12-28&to=${addDays("2026-12-28", 45)}`, "from=2026-12-28&to=2026-12-27", "from=2026-12-28", "from=x&to=y"]) {
      expect(await refused(ana, "GET", `/calendar?${query}`)).toBe("400 invalid_input");
    }
    expect(await refused(ana, "GET", "/days/2027-02-29")).toBe("400 invalid_input");
  });
});

describe("done meals", () => {
  it("stay in the calendar and on the day page", async () => {
    const ana = await cook("Ana");
    const recipe = await addRecipe(ana);
    const day = today();
    const { meals } = await write(ana, "POST", "/meals", { recipeId: recipe.id, day });
    expect((await write(ana, "PUT", `/meals/${meals[0]!.id}/done`, {})).meals).toEqual([]);
    expect((await calendar(ana, day)).meals).toMatchObject([{ name: "Adobo", done: true }]);
    expect((await dayOf(ana, day)).meals).toMatchObject([{ done: true, ingredients: [{ name: "Onions", amount: "2" }], recipe: { id: recipe.id, body: "Simmer." } }]);
  });
});

describe("midnight in Brussels", () => {
  // Winter: Brussels is one hour ahead of UTC. Summer: two.
  it.each([["2027-01-14T23:00:00Z", "2027-01-15"], ["2027-07-14T22:00:00Z", "2027-07-15"]])("%s starts %s", async (midnight, day) => {
    const ana = await cook("Ana");
    await write(ana, "POST", "/meals", { name: "Soup", day: addDays(day, -1) });
    vi.useFakeTimers({ now: Date.parse(midnight) - 1000, toFake: ["Date"] });
    expect(await view(ana)).toMatchObject({ today: addDays(day, -1), meals: [{ name: "Soup" }] });
    vi.setSystemTime(Date.parse(midnight));
    expect(await view(ana)).toMatchObject({ today: day, meals: [] });
    expect((await calendar(ana, addDays(day, -1))).meals).toHaveLength(1);
  });
});

describe("a shared kitchen", () => {
  it("shows a party only to its own guests", async () => {
    const [ana, ben] = [await cook("Ana"), await cook("Ben")];
    await share(ana, ben);
    // Half past midnight on 16 January in Brussels, still the 15th in UTC.
    const startsAt = Date.parse("2027-01-15T23:30:00Z");
    const { party } = await createParty({ startsAt, guests: [ana.person] });
    expect((await calendar(ana, "2027-01-11", "2027-01-17")).parties).toEqual([{ id: party.id, name: party.name, theme: party.theme, startsAt, day: "2027-01-16" }]);
    expect((await dayOf(ana, "2027-01-16")).parties).toHaveLength(1);
    expect((await dayOf(ana, "2027-01-15")).parties).toEqual([]);
    expect((await calendar(ben, "2027-01-11", "2027-01-17")).parties).toEqual([]);
    expect((await dayOf(ben, "2027-01-16")).parties).toEqual([]);
    await setGuests(party.id, [ben.person]);
    expect((await calendar(ana, "2027-01-11", "2027-01-17")).parties).toEqual([]);
    expect((await calendar(ben, "2027-01-11", "2027-01-17")).parties).toHaveLength(1);
  });

  it("shows the others only name and ingredients of an 'Only me' recipe", async () => {
    const [ana, ben] = [await cook("Ana"), await cook("Ben")];
    await share(ana, ben);
    const day = today();
    const [mine, ours] = [await addRecipe(ana), await addRecipe(ana, "kitchen")];
    await write(ana, "POST", "/meals", { recipeId: mine.id, day });
    await write(ana, "POST", "/meals", { recipeId: ours.id, day });
    const ingredients = [{ name: "Onions", amount: "2" }];
    const [hidden, open] = (await dayOf(ben, day)).meals;
    expect(hidden).toMatchObject({ name: "Adobo", ingredients, recipe: null });
    expect(JSON.stringify(hidden)).not.toContain(mine.id);
    expect(open).toMatchObject({ ingredients, recipe: { id: ours.id, url: "https://example.com/adobo", body: "Simmer." } });
    expect((await dayOf(ana, day)).meals[0]!.recipe?.id).toBe(mine.id);
  });

  it("keeps other kitchens out", async () => {
    const [ana, ben] = [await cook("Ana"), await cook("Ben")];
    const day = today();
    await write(ana, "POST", "/meals", { name: "Soup", day, title: "Secret" });
    expect(await calendar(ben, day)).toEqual({ meals: [], titles: [], parties: [] });
    expect((await dayOf(ben, day)).meals).toEqual([]);
  });
});
