import { describe, expect, it } from "vitest";
import type { Idea, PersonRef, ShoppingItem } from "../src/shared/api";
import type { Course } from "../src/shared/rules";
import { brusselsParts, formatWhen, fromBrussels } from "../src/client/lib/dates";
import { ideasByCourse, stillOpenSentence } from "../src/client/lib/party";
import { deleteIngredientsText, dishIngredients, itemLine, splitItems, toBuyCount, withMarks } from "../src/client/lib/shopping";

let seq = 0;
function idea(course: Course, cooks: string[] = []): Idea {
  seq++;
  return {
    id: `i${seq}`,
    name: `Dish ${seq}`,
    course,
    note: null,
    suggestedBy: { id: "p1", name: "Anna" },
    cooks: cooks.map((id) => ({ id, name: id })),
    createdAt: seq,
  };
}

describe("still open sentence", () => {
  it("counts ideas without a cook and names empty courses", () => {
    const ideas = [idea("main", ["a"]), idea("main"), idea("side", ["b"]), idea("dessert"), idea("dessert", ["a"]), idea("drinks", ["c"])];
    expect(stillOpenSentence(ideas)).toBe("Still open: 2 ideas need a cook, and there is no starter yet.");
  });

  it("uses the singular for one idea", () => {
    const ideas = ["starter", "main", "side", "dessert", "drinks"].map((c) => idea(c as Course, ["a"]));
    ideas.push(idea("main"));
    expect(stillOpenSentence(ideas)).toBe("Still open: 1 idea needs a cook.");
  });

  it("lists several empty courses, but never other", () => {
    const ideas = [idea("main", ["a"]), idea("dessert", ["a"]), idea("drinks", ["a"])];
    expect(stillOpenSentence(ideas)).toBe("Still open: there is no starter or side yet.");
    expect(stillOpenSentence([])).toBe("Still open: there is no starter, main, side, dessert or drinks yet.");
  });

  it("says when nothing is open", () => {
    const ideas = ["starter", "main", "side", "dessert", "drinks"].map((c) => idea(c as Course, ["a"]));
    expect(stillOpenSentence(ideas)).toBe("Every idea has a cook, and every course has a dish.");
  });
});

describe("ideas by course", () => {
  it("returns every course in the fixed order, also when empty", () => {
    const grouped = ideasByCourse([idea("other"), idea("starter")]);
    expect(grouped.map(([course]) => course)).toEqual(["starter", "main", "side", "dessert", "drinks", "other"]);
    expect(grouped[1]?.[1]).toEqual([]);
  });
});

describe("Brussels times", () => {
  it("converts winter and summer times to UTC", () => {
    expect(fromBrussels("2026-12-25", "18:00")).toBe(Date.UTC(2026, 11, 25, 17, 0));
    expect(fromBrussels("2026-07-01", "12:30")).toBe(Date.UTC(2026, 6, 1, 10, 30));
  });

  it("round-trips through the form fields", () => {
    const ms = Date.UTC(2026, 2, 29, 9, 15);
    const { date, time } = brusselsParts(ms);
    expect(fromBrussels(date, time)).toBe(ms);
  });

  it("rejects invalid input", () => {
    expect(fromBrussels("", "18:00")).toBeNull();
    expect(fromBrussels("2026-02-30", "18:00")).toBeNull();
    expect(fromBrussels("2026-12-25", "25:00")).toBeNull();
  });

  it("formats with the year only when it differs", () => {
    const christmas = Date.UTC(2026, 11, 25, 17, 0);
    expect(formatWhen(christmas, Date.UTC(2026, 11, 1))).toBe("Friday 25 December at 18:00");
    expect(formatWhen(christmas, Date.UTC(2025, 11, 1))).toBe("Friday 25 December 2026 at 18:00");
  });
});

describe("shopping list helpers", () => {
  const ana = { id: "ana", name: "Ana" };
  const rosa = { id: "rosa", name: "Rosa" };
  function item(id: string, extra: Partial<ShoppingItem> = {}): ShoppingItem {
    return { id, name: id, amount: null, dish: null, addedBy: ana, gettingBy: null, boughtBy: null, boughtAt: null, createdAt: 1, ...extra };
  }

  const cooked = dishIdea("cooked", "main", [rosa]);
  const uncooked = dishIdea("uncooked", "starter", []);
  const later = dishIdea("later", "dessert", [ana]);
  const ideas = [later, uncooked, cooked];
  function dishIdea(id: string, course: Course, cooks: PersonRef[]): Idea {
    return { id, name: id, course, note: null, suggestedBy: ana, cooks, createdAt: 1 };
  }
  const dishOf = (dish: Idea) => ({ id: dish.id, name: dish.name });

  it("put items to buy by dish in party order, other things last, and what is there newest first", () => {
    const items = [
      item("ice", { createdAt: 1 }),
      item("cream", { createdAt: 2, dish: dishOf(later) }),
      item("soy-2", { createdAt: 4, dish: dishOf(cooked) }),
      item("soy-1", { createdAt: 3, dish: dishOf(cooked), gettingBy: rosa }),
      item("x", { boughtBy: rosa, boughtAt: 10 }),
      item("y", { boughtBy: rosa, boughtAt: 20, dish: dishOf(uncooked) }),
    ];
    const { toBuy, waiting, gotIt } = splitItems(items, ideas);
    expect(toBuy.map((group) => [group.dish?.id ?? null, group.items.map((i) => i.id)])).toEqual([
      ["cooked", ["soy-1", "soy-2"]],
      ["later", ["cream"]],
      [null, ["ice"]],
    ]);
    expect(waiting).toEqual([]);
    expect(gotIt.map((i) => i.id)).toEqual(["y", "x"]);
    expect(toBuyCount(items, ideas)).toBe(4);
  });

  it("keep ingredients of a dish nobody makes waiting, unless someone is getting them", () => {
    const items = [item("a", { dish: dishOf(uncooked) }), item("b", { dish: dishOf(uncooked), gettingBy: rosa }), item("c")];
    const { toBuy, waiting } = splitItems(items, ideas);
    expect(waiting.map((group) => [group.dish?.id, group.items.map((i) => i.id)])).toEqual([["uncooked", ["a"]]]);
    expect(toBuy.map((group) => group.items.map((i) => i.id))).toEqual([["b"], ["c"]]);
    expect(toBuyCount(items, ideas)).toBe(2);
    // Someone takes the dish: its ingredients move to "To buy". Backing out moves them back.
    const taken = ideas.map((each) => (each.id === "uncooked" ? { ...each, cooks: [ana] } : each));
    expect(splitItems(items, taken).waiting).toEqual([]);
    expect(toBuyCount(items, taken)).toBe(3);
  });

  it("count the ingredients of a dish that are there", () => {
    const items = [item("a", { dish: dishOf(cooked), createdAt: 2 }), item("b", { dish: dishOf(cooked), boughtBy: rosa, boughtAt: 3, createdAt: 1 }), item("c")];
    const { items: list, have } = dishIngredients(items, "cooked");
    expect(list.map((i) => i.id)).toEqual(["b", "a"]);
    expect(have).toBe(1);
  });

  it("say what deleting a dish does to its ingredients", () => {
    expect(deleteIngredientsText([item("a")])).toBe("Its ingredients are removed from the shopping list too.");
    expect(deleteIngredientsText([item("a"), item("b", { gettingBy: rosa })])).toMatch(/^Its ingredients that nobody has or is getting/);
  });

  it("show a mark at once, before the server answers", () => {
    const items = [item("a"), item("b", { boughtBy: rosa, boughtAt: 5 })];
    const marked = withMarks(items, { a: true, b: false }, ana, 99);
    expect(marked[0]).toMatchObject({ boughtBy: ana, boughtAt: 99 });
    expect(marked[1]).toMatchObject({ boughtBy: null, boughtAt: null });
    expect(withMarks(items, {}, ana, 99)).toEqual(items);
  });

  it("say who added an item or has it, and for which dish when asked", () => {
    const dish = { id: "d", name: "Chicken adobo" };
    expect(itemLine(item("a", { dish, addedBy: rosa }), "ana", true)).toBe("For Chicken adobo, added by Rosa");
    expect(itemLine(item("a", { dish, addedBy: rosa }), "ana", false)).toBe("Added by Rosa");
    expect(itemLine(item("a"), "ana", true)).toBe("");
    expect(itemLine(item("a", { dish }), "ana", true)).toBe("For Chicken adobo");
    expect(itemLine(item("a", { boughtBy: rosa, boughtAt: 1 }), "ana", false)).toBe("Rosa has it");
    expect(itemLine(item("a", { dish, boughtBy: ana, boughtAt: 1 }), "ana", true)).toBe("For Chicken adobo, you have it");
    expect(itemLine(item("a", { dish, boughtBy: ana, boughtAt: 1 }), "ana", false)).toBe("You have it");
  });
});
