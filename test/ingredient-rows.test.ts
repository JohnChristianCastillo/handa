// A pasted list that was not read yet when its form is saved: read in the same
// click, unless something would get lost.

import { describe, expect, it } from "vitest";
import { EMPTY_ROW, hasUnread, NO_LIST, readList, readUnread, rowsToSave, type IngredientRow, type PastedList } from "../src/client/lib/ingredientRows";
import { addRecipeLines } from "../src/client/lib/ingredients";
import { t } from "../src/client/i18n";
import { LIMITS } from "../src/shared/rules";

const open = (text: string): PastedList => ({ ...NO_LIST, box: { text } });
const typed = (name: string, amount = ""): IngredientRow => ({ name, amount, have: false });
const manyLines = (n: number) => Array.from({ length: n }, (_, i) => `1 kg thing ${"abcdefgh"[i % 8]}${"abcdefgh"[Math.floor(i / 8)]}`).join("\n");

describe("saving with a list still in the paste field", () => {
  it("reads it so it is saved in one click, and keeps the rows typed by hand", () => {
    const rows = [{ ...typed("rice", "1 kg"), have: true }, EMPTY_ROW];
    const read = readUnread(rows, open("2 onions\nsalt"), "dish");
    expect(read).toMatchObject({ found: true, mustCheck: false, list: { box: null, notice: null } });
    expect(rowsToSave(read?.rows ?? [])).toEqual([
      { name: "rice", amount: "1 kg", have: true },
      { name: "onions", amount: "2", have: false },
      { name: "salt", amount: "", have: false },
    ]);
  });

  it("keeps the id of a saved ingredient", () => {
    const read = readUnread([{ ...typed("rice"), id: "one" }], open("salt"), "recipe");
    expect(rowsToSave(read?.rows ?? [])[0]).toMatchObject({ id: "one", name: "rice" });
  });

  it("does nothing for a closed or an empty field", () => {
    expect(readUnread([typed("rice")], NO_LIST, "dish")).toBeNull();
    expect(readUnread([typed("rice")], open(" \n "), "dish")).toBeNull();
    expect(hasUnread(open(" \n ").box)).toBe(false);
    expect(hasUnread(open("salt").box)).toBe(true);
  });

  it("gives the full lines for the recipe text, below those read before", () => {
    const text = "* 3 cloves garlic, minced\n* salt";
    expect(addRecipeLines("", text)).toBe("3 cloves garlic, minced\nsalt");
    expect(addRecipeLines("1 onion", text)).toBe("1 onion\n3 cloves garlic, minced\nsalt");
  });
});

describe("stops saving when something would get lost", () => {
  it("no ingredients found: the text stays, and the next click saves without it", () => {
    const rows = [typed("rice")];
    const read = readUnread(rows, open("123\n---"), "dish");
    expect(read).toMatchObject({ found: false, mustCheck: true, rows, list: { box: { text: "123\n---", error: t("paste.nothing") }, notice: t("paste.check") } });
    expect(readUnread(rows, read?.list ?? NO_LIST, "dish")).toBeNull();
  });

  it.each(["dish", "recipe"] as const)("more lines than fit on a %s", (holder) => {
    const max = holder === "dish" ? LIMITS.ingredientsPerDish : LIMITS.ingredientsPerRecipe;
    expect(readList([], manyLines(max), holder).mustCheck).toBe(false);
    const read = readList([typed("rice")], manyLines(max), holder);
    expect(read.mustCheck).toBe(true);
    expect(read.rows).toHaveLength(max);
    expect(read.list.summary?.notFitting).toBe(1);
  });

  it("a name or an amount that is too long", () => {
    expect(readList([], `2 ${"onion".repeat(20)}`, "dish").mustCheck).toBe(true);
    const amount = `2 (${"about ".repeat(8)}500 g)`;
    const read = readList([], `${amount} onions`, "dish");
    expect(read.rows).toMatchObject([{ name: "onions", amount }]);
    expect(read.mustCheck).toBe(true);
  });

  it("an ingredient already in a row typed by hand, but not one read twice", () => {
    const read = readList([typed("Salt")], "salt\n2 onions", "dish");
    expect(read.mustCheck).toBe(true);
    expect(rowsToSave(read.rows).map((row) => row.name)).toEqual(["Salt", "onions"]);
    expect(readList(readList([], "salt", "dish").rows, "salt", "dish").mustCheck).toBe(false);
  });

  it("words left out of a name: only for a recipe, because a dish keeps the full lines", () => {
    expect(readList([], "3 cloves garlic, minced", "dish").mustCheck).toBe(false);
    expect(readList([], "3 cloves garlic, minced", "recipe").mustCheck).toBe(true);
    expect(readList([], "3 cloves garlic", "recipe").mustCheck).toBe(false);
  });

  it("the next click saves the rows shown", () => {
    const read = readUnread([], open("3 cloves garlic, minced"), "recipe");
    expect(readUnread(read?.rows ?? [], read?.list ?? NO_LIST, "recipe")).toBeNull();
    expect(rowsToSave(read?.rows ?? [])).toEqual([{ name: "garlic", amount: "3 cloves", have: false }]);
  });
});
