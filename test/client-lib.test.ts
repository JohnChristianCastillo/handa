import { describe, expect, it } from "vitest";
import type { Idea, ShoppingItem } from "../src/shared/api";
import type { Course } from "../src/shared/rules";
import { brusselsParts, formatWhen, fromBrussels } from "../src/client/lib/dates";
import { ideasByCourse, stillOpenSentence } from "../src/client/lib/party";
import { itemLine, splitItems, toBuyCount, withMarks } from "../src/client/lib/shopping";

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

  it("put items to buy oldest first and bought items newest first", () => {
    const items = [
      item("b", { createdAt: 2 }),
      item("a", { createdAt: 1, gettingBy: rosa }),
      item("x", { boughtBy: rosa, boughtAt: 10 }),
      item("y", { boughtBy: rosa, boughtAt: 20 }),
    ];
    const { toBuy, bought } = splitItems(items);
    expect(toBuy.map((i) => i.id)).toEqual(["a", "b"]);
    expect(bought.map((i) => i.id)).toEqual(["y", "x"]);
    expect(toBuyCount(items)).toBe(2);
  });

  it("show a mark at once, before the server answers", () => {
    const items = [item("a"), item("b", { boughtBy: rosa, boughtAt: 5 })];
    const marked = withMarks(items, { a: true, b: false }, ana, 99);
    expect(marked[0]).toMatchObject({ boughtBy: ana, boughtAt: 99 });
    expect(marked[1]).toMatchObject({ boughtBy: null, boughtAt: null });
    expect(withMarks(items, {}, ana, 99)).toEqual(items);
  });

  it("say who added or bought an item, and for which dish", () => {
    const dish = { id: "d", name: "Chicken adobo" };
    expect(itemLine(item("a", { dish, addedBy: rosa }), "ana")).toBe("For Chicken adobo, added by Rosa");
    expect(itemLine(item("a"), "ana")).toBe("Added by you");
    expect(itemLine(item("a", { boughtBy: rosa, boughtAt: 1 }), "ana")).toBe("Bought by Rosa");
    expect(itemLine(item("a", { dish, boughtBy: ana, boughtAt: 1 }), "ana")).toBe("For Chicken adobo, bought by you");
  });
});
