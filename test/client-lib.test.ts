import { describe, expect, it } from "vitest";
import type { Idea, PersonRef, ShoppingItem } from "../src/shared/api";
import type { Course } from "../src/shared/rules";
import { brusselsParts } from "../src/shared/dates";
import { matchKey } from "../src/shared/names";
import { formatWhen, fromBrussels } from "../src/client/lib/dates";
import { ideasByCourse, moveItem, stillOpenSentence, withCourseOrder } from "../src/client/lib/party";
import { pastedImage, type PasteData } from "../src/client/lib/paste";
import {
  deleteIngredientsText,
  dishIngredients,
  ingredientNames,
  itemLine,
  mergedLine,
  mergeItems,
  splitItems,
  toBuyCount,
  withMarks,
} from "../src/client/lib/shopping";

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
    photoId: null,
    hasRecipe: false,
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

describe("dish order", () => {
  it("moves one item up or down", () => {
    expect(moveItem(["a", "b", "c", "d"], 0, 2)).toEqual(["b", "c", "a", "d"]);
    expect(moveItem(["a", "b", "c", "d"], 3, 1)).toEqual(["a", "d", "b", "c"]);
    expect(moveItem(["a", "b"], 1, 1)).toEqual(["a", "b"]);
  });

  it("reorders one course and leaves the others as they were", () => {
    const [s, m1, m2, d] = [idea("starter"), idea("main"), idea("main"), idea("dessert")];
    const next = withCourseOrder([s!, m1!, m2!, d!], "main", [m2!, m1!]);
    expect(ideasByCourse(next).map(([, list]) => list.map((i) => i.id))).toEqual([[s!.id], [m2!.id, m1!.id], [], [d!.id], [], []]);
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
    return { id, name: id, course, note: null, suggestedBy: ana, cooks, photoId: null, hasRecipe: false, createdAt: 1 };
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

  it("match ingredients on the name, ignoring case and extra spaces, but not plurals or spelling", () => {
    expect(matchKey("  Soy   Sauce ")).toBe("soy sauce");
    expect(matchKey("SOY SAUCE")).toBe(matchKey("soy sauce"));
    expect(matchKey("Onions")).not.toBe(matchKey("Onion"));
    expect(matchKey("Soysauce")).not.toBe(matchKey("Soy sauce"));
  });

  it("suggest each ingredient name once, in the spelling used first", () => {
    const items = [item("b", { name: "soy sauce", createdAt: 2 }), item("a", { name: "Soy sauce", createdAt: 1 }), item("c", { name: "Garlic", createdAt: 3 })];
    expect(ingredientNames(items)).toEqual(["Garlic", "Soy sauce"]);
    expect(ingredientNames([])).toEqual([]);
  });

  it("merge the same ingredients into rows sorted by name, joining amounts in list order", () => {
    const adobo = { id: "adobo", name: "Chicken adobo" };
    const pancit = { id: "pancit", name: "Pancit" };
    const items = [
      item("a", { name: "Soy sauce", amount: "1 cup", dish: adobo, createdAt: 1 }),
      item("g", { name: "Garlic", createdAt: 2 }),
      item("b", { name: "soy  sauce", amount: null, dish: pancit, createdAt: 3 }),
      item("c", { name: "SOY SAUCE", amount: "5 tsp", dish: adobo, createdAt: 4 }),
      item("d", { name: "Soy sauces", amount: "1 l", createdAt: 5 }),
    ];
    const rows = mergeItems(items);
    expect(rows.map((row) => [row.name, row.items.map((i) => i.id), row.amounts, row.dishes])).toEqual([
      ["Garlic", ["g"], "", []],
      ["Soy sauce", ["a", "b", "c"], "1 cup + 5 tsp", ["Chicken adobo", "Pancit"]],
      ["Soy sauces", ["d"], "1 l", []],
    ]);
    // Same units are still written one after the other, never added up.
    expect(mergeItems([item("x", { name: "Rice", amount: "1 kg" }), item("y", { name: "rice", amount: "1 kg" })])[0]!.amounts).toBe("1 kg + 1 kg");
    expect(mergeItems([item("x", { amount: null }), item("x2", { name: "x" })])[0]!.amounts).toBe("");
  });

  it("say which dishes a merged row is for, and who has it", () => {
    const adobo = { id: "adobo", name: "Chicken adobo" };
    const pancit = { id: "pancit", name: "Pancit" };
    const [row] = mergeItems([item("a", { dish: adobo }), item("a2", { name: "a", dish: pancit }), item("a3", { name: "a" })]);
    expect(mergedLine(row!, "ana")).toBe("For Chicken adobo and Pancit");
    const [plain] = mergeItems([item("a"), item("a2", { name: "a" })]);
    expect(mergedLine(plain!, "ana")).toBe("");
    const [byRosa] = mergeItems([item("a", { dish: adobo, boughtBy: rosa, boughtAt: 1 }), item("a2", { name: "a", dish: pancit, boughtBy: rosa, boughtAt: 2 })]);
    expect(mergedLine(byRosa!, "ana")).toBe("For Chicken adobo and Pancit, Rosa has it");
    const [both] = mergeItems([item("a", { boughtBy: ana, boughtAt: 1 }), item("a2", { name: "a", boughtBy: rosa, boughtAt: 2 })]);
    expect(mergedLine(both!, "ana")).toBe("Rosa and you have it");
    expect(mergedLine(both!, "someone")).toBe("Ana and Rosa have it");
  });
});

describe("pastedImage", () => {
  const png = new File([new Uint8Array([1, 2, 3])], "image.png", { type: "image/png" });
  const pdf = new File([new Uint8Array([4])], "doc.pdf", { type: "application/pdf" });
  function clip(files: File[], text = "", html = ""): PasteData {
    return { files, getData: (format) => (format === "text/plain" ? text : format === "text/html" ? html : "") };
  }

  it("takes the image outside a text field, also when there is text", () => {
    expect(pastedImage(clip([png]), false)).toBe(png);
    expect(pastedImage(clip([png], "Pasta salad"), false)).toBe(png);
  });

  it("lets text win in a text field, but takes an image without text", () => {
    expect(pastedImage(clip([png], "Pasta salad"), true)).toBeNull();
    expect(pastedImage(clip([png], "   "), true)).toBe(png);
    // A picture copied from a web page comes with HTML, which a text field does not take.
    expect(pastedImage(clip([png], "", '<img src="https://example.com/a.png">'), true)).toBe(png);
  });

  it("never turns a web address or other files into a photo", () => {
    expect(pastedImage(clip([], "https://example.com/photo.jpg"), false)).toBeNull();
    expect(pastedImage(clip([pdf]), false)).toBeNull();
    expect(pastedImage(clip([pdf, png]), false)).toBe(png);
    expect(pastedImage(null, false)).toBeNull();
  });
});
