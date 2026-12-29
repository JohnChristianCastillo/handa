// The browser side of the kitchen's shopping list: which rows there are and what a tap changes.

import { describe, expect, it } from "vitest";
import type { KitchenItem, KitchenMeal, KitchenResponse } from "../src/shared/api";
import { addDays } from "../src/shared/dates";
import {
  cookingMeals,
  isUnsaved,
  kitchenLine,
  kitchenNames,
  kitchenSections,
  marksFor,
  withAtHome,
  withMarks,
  withRecipe,
  withScale,
  type KitchenRow,
} from "../src/client/lib/kitchen";

const ana = { id: "ana", name: "Ana" };
const ben = { id: "ben", name: "Ben" };

function meal(name: string, ingredients: [name: string, amount: string | null][], over: Partial<KitchenMeal> = {}): KitchenMeal {
  return {
    id: name,
    name,
    recipeId: `recipe-${name}`,
    scale: "1",
    day: null,
    title: null,
    ingredients: ingredients.map(([ingredient, amount], index) => ({ id: `${name}-${index}`, name: ingredient, amount, gotBy: null, gotAt: null })),
    addedBy: ana,
    createdAt: 1,
    updatedAt: 1,
    ...over,
  };
}

function item(name: string, over: Partial<KitchenItem> = {}): KitchenItem {
  return { id: `item-${name}`, name, amount: null, addedBy: ana, gotBy: null, gotAt: null, createdAt: 1, ...over };
}

function view(over: Partial<KitchenResponse>): KitchenResponse {
  return { me: ana, kitchen: true, kitchenTheme: "everyday", isAdmin: false, today: "2026-12-28", meals: [], items: [], pantry: [], ownerId: ana.id, people: [ana, ben], invitedBy: [], ...over };
}

const brief = (rows: readonly KitchenRow[]) => rows.map((row) => [row.name, row.amount]);

describe("the rows of the kitchen list", () => {
  const adobo = meal("Adobo", [["Onions", "2"], ["Pork", "500 g"], ["Salt", null]]);
  const pancit = meal("Pancit", [["onions ", "1"], ["Pork", "300 g"], ["Salt", "a pinch"]]);

  it("adds up the same ingredient, by name", () => {
    const { toBuy } = kitchenSections(view({ meals: [adobo, pancit], items: [item("Coffee")] }), "7");
    expect(brief(toBuy)).toEqual([
      ["Coffee", ""],
      ["Onions", "3"],
      ["Pork", "800 g"],
      ["Salt", "a pinch + some"],
    ]);
    expect(kitchenLine(toBuy[1]!.parts, "ana")).toBe("For Adobo and Pancit");
  });

  it("puts the scale of each meal in the amounts", () => {
    const { toBuy } = kitchenSections(withScale(view({ meals: [adobo, pancit] }), "Adobo", "2"), "7");
    expect(brief(toBuy)).toContainEqual(["Pork", "1300 g"]);
  });

  it("counts meals from today up to the chosen day, and those without a day", () => {
    const meals = [
      meal("Past", [["A", null]], { day: "2026-12-27" }),
      meal("Now", [["B", null]], { day: "2026-12-28" }),
      meal("Third", [["C", null]], { day: "2026-12-30" }),
      meal("Fourth", [["D", null]], { day: "2026-12-31" }),
      meal("Any", [["E", null]]),
    ];
    const names = (days: "1" | "3" | "7") => kitchenSections(view({ meals }), days).toBuy.map((row) => row.name);
    expect(names("1")).toEqual(["B", "E"]);
    expect(names("3")).toEqual(["B", "C", "E"]);
    expect(names("7")).toEqual(["B", "C", "D", "E"]);
    expect(addDays("2026-12-30", 3)).toBe("2027-01-02");
  });

  it("moves what is usually at home out of 'To buy', until it is ticked", () => {
    const start = withAtHome(view({ meals: [adobo, pancit] }), " SALT", true);
    const { toBuy, atHome } = kitchenSections(start, "7");
    expect(toBuy.map((row) => row.name)).toEqual(["Onions", "Pork"]);
    expect(atHome.map((row) => row.name)).toEqual(["Salt"]);
    const ticked = kitchenSections(withMarks(start, marksFor(atHome[0]!.parts, true), 5), "7");
    expect(ticked.atHome).toEqual([]);
    expect(ticked.gotIt.map((row) => row.name)).toEqual(["Salt"]);
    expect(kitchenSections(withAtHome(start, "salt", false), "7").atHome).toEqual([]);
  });

  it("ticks exactly the parts of the row", () => {
    const start = view({ meals: [adobo, pancit], items: [item("Onions")] });
    const onions = kitchenSections(start, "7").toBuy.find((row) => row.key === "onions")!;
    const marks = marksFor(onions.parts, true);
    expect(marks).toEqual([
      { mealId: "Adobo", ingredientId: "Adobo-0", got: true },
      { mealId: "Pancit", ingredientId: "Pancit-0", got: true },
      { itemId: "item-Onions", got: true },
    ]);
    const after = kitchenSections(withMarks(start, marks.slice(0, 1), 5), "7");
    expect(brief(after.gotIt)).toEqual([["Onions", "2"]]);
    expect(brief(after.toBuy)[0]).toEqual(["onions ", "1 + some"]);
  });

  it("keeps who had it first when it is ticked again", () => {
    const start = view({ items: [item("Milk", { gotBy: ben, gotAt: 2 })] });
    expect(withMarks(start, [{ itemId: "item-Milk", got: true }], 5).items[0]).toMatchObject({ gotBy: ben, gotAt: 2 });
  });
});

describe("the line under a row", () => {
  const line = (over: Partial<KitchenResponse>) => {
    const { toBuy, gotIt } = kitchenSections(view(over), "7");
    return kitchenLine([...toBuy, ...gotIt][0]!.parts, "ana");
  };

  it("names other people, not yourself", () => {
    expect(line({ items: [item("Milk")] })).toBe("");
    expect(line({ items: [item("Milk", { addedBy: ben })] })).toBe("Added by Ben");
    expect(line({ items: [item("Milk", { gotBy: ana, gotAt: 2 })] })).toBe("");
    expect(line({ items: [item("Milk", { gotBy: ben, gotAt: 2 })] })).toBe("Ben has it");
    const both = [item("Milk", { gotBy: ana, gotAt: 2 }), item("milk", { id: "other", gotBy: ben, gotAt: 2 })];
    expect(line({ items: both })).toBe("Ben and you have it");
  });
});

describe("ticking a recipe", () => {
  const recipe = { id: "recipe-Adobo", name: "Adobo" };

  it("shows at once, and only once", () => {
    const once = withRecipe(view({}), recipe, true, 5);
    expect(cookingMeals(once).map((one) => [one.name, isUnsaved(one)])).toEqual([["Adobo", true]]);
    expect(withRecipe(once, recipe, true, 6)).toBe(once);
  });

  it("takes off only that recipe without a day", () => {
    const planned = meal("Planned", [["Pork", null]], { recipeId: recipe.id, day: "2026-12-29" });
    const start = view({ meals: [meal("Adobo", [["Pork", null]]), planned], items: [item("Coffee")] });
    const after = withRecipe(start, recipe, false, 5);
    expect(after.meals).toEqual([planned]);
    expect(after.items).toEqual(start.items);
  });
});

it("suggests every name once", () => {
  const names = kitchenNames(view({ meals: [meal("Adobo", [["Pork", null], ["Onions", null]])], items: [item("onions"), item("Coffee")] }));
  expect(names).toEqual(["Coffee", "Onions", "Pork"]);
});
