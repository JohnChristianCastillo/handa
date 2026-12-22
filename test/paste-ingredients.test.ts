// The reading rules for a pasted ingredient list, on John's own example and
// the other lines the rules were made with, and the helpers around them.

import { describe, expect, it } from "vitest";
import { cleanLine, cleanRecipePaste, isList, MAX_LINE, parseLine, parseList, putBack, readPasted, recipeLines } from "../src/client/lib/ingredients";

const pancit = `* 21 oz pancit canton noodles flour stick noodles
* ▢1/2 lb [pork belly](https://panlasangpinoy.com/pork-belly-101-the-perfect-recipes-reheating-procedures-substitutes/)
* ▢1/4 lb pork liver sliced thin
* ▢1 cup milk for soaking liver
* ▢4 pieces kikiam sliced diagonally
* ▢2 pieces Chinese sausage sliced diagonally
* ▢1/2 lb shrimp peeled, heads and shells reserved
* ▢12 pieces quail eggs boiled and peeled
* ▢2 cups cabbage chopped
* ▢1 cup long green beans cut into 2 inch pieces
* ▢1 medium carrot julienned
* ▢1 medium red bell pepper sliced into strips
* ▢6 cloves [garlic](https://panlasangpinoy.com/what-is-garlic/) minced
* ▢1 medium [onion](https://panlasangpinoy.com/onion/) sliced
* ▢3 tablespoons oyster sauce
* ▢2 tablespoons [soy sauce](https://panlasangpinoy.com/soy-sauce/)
* ▢1 teaspoon sesame oil
* ▢1 piece Knorr Shrimp cube
* ▢2 tablespoons cornstarch dissolved in stock
* ▢4 cups water for boiling pork
* ▢3 tablespoons cooking oil
* ▢salt and pepper to taste`;
const other = `For the sauce:
▢ 1½ cups coconut milk
- ¾ cup brown sugar
• 2-3 cloves garlic, crushed
1. 500g flour
2 (14 oz) cans condensed milk
1 1/2 tbsp. vinegar
chopped parsley
2 el sojasaus
3 teentjes look, fijngehakt
1,5 kg kippendijen
200 g crème fraîche
2 ajuinen in ringen
1 large egg
2 lemons
4 garlic cloves
peper en zout naar smaak

100% cacao`;
const E = (amount: string, name: string, leftOut = "") => ({ amount, name, leftOut });
const want1 = [E("21 oz","pancit canton noodles flour stick noodles"),E("1/2 lb","pork belly"),E("1/4 lb","pork liver","sliced thin"),E("1 cup","milk","for soaking liver"),E("4 pieces","kikiam","sliced diagonally"),E("2 pieces","Chinese sausage","sliced diagonally"),E("1/2 lb","shrimp","peeled, heads and shells reserved"),E("12 pieces","quail eggs","boiled and peeled"),E("2 cups","cabbage","chopped"),E("1 cup","long green beans","cut into 2 inch pieces"),E("1 medium","carrot","julienned"),E("1 medium","red bell pepper","sliced into strips"),E("6 cloves","garlic","minced"),E("1 medium","onion","sliced"),E("3 tablespoons","oyster sauce"),E("2 tablespoons","soy sauce"),E("1 teaspoon","sesame oil"),E("1 piece","Knorr Shrimp cube"),E("2 tablespoons","cornstarch","dissolved in stock"),E("4 cups","water","for boiling pork"),E("3 tablespoons","cooking oil"),E("to taste","salt and pepper")];
const want2 = [{heading:"For the sauce"},E("1 1/2 cups","coconut milk"),E("3/4 cup","brown sugar"),E("2-3 cloves","garlic","crushed"),E("500g","flour"),E("2 (14 oz) cans","condensed milk"),E("1 1/2 tbsp.","vinegar"),E("","chopped parsley"),E("2 el","sojasaus"),E("3 teentjes","look","fijngehakt"),E("1,5 kg","kippendijen"),E("200 g","crème fraîche"),E("2","ajuinen","in ringen"),E("1 large","egg"),E("2","lemons"),E("4","garlic cloves"),E("naar smaak","peper en zout"),E("","100% cacao")];

describe("reading a pasted ingredient list", () => {
  it("reads John's pancit list into 22 rows", () => {
    expect(parseList(pancit)).toEqual(want1);
  });

  it("reads the other example lines, headings and Dutch included", () => {
    expect(parseList(other)).toEqual(want2);
  });

  it("covers all 40 lines", () => {
    expect(want1.length + want2.length).toBe(40);
  });

  it("cuts a line at 300 characters before reading it", () => {
    const long = `2 cups ${"a".repeat(400)}`;
    expect(cleanLine(long)).toHaveLength(MAX_LINE);
    expect(parseLine(long)).toEqual({ amount: "2 cups", name: "a".repeat(MAX_LINE - 7), leftOut: "" });
  });

  it("skips lines without letters", () => {
    expect(parseLine("▢ ")).toBeNull();
    expect(parseLine("12")).toBeNull();
  });
});

describe("pasted lists in the forms", () => {
  it("reads two or more lines as a list, one line as an ordinary paste", () => {
    expect(isList("garlic")).toBe(false);
    expect(isList("garlic\n\n")).toBe(false);
    expect(isList("garlic\r\nonion")).toBe(true);
  });

  it("marks only names the dish already had, keeps a name twice in the text, and fills only the room left", () => {
    const result = readPasted("For the sauce:\n2 cloves Garlic, minced\n1 onion\n1 tsp garlic\nsalt\npepper", ["Onion"], 3);
    expect(result.headings).toEqual(["For the sauce"]);
    expect(result.rows).toEqual([
      { name: "Garlic", amount: "2 cloves", have: false, leftOut: "minced", duplicate: false },
      { name: "onion", amount: "1", have: false, leftOut: "", duplicate: true },
      { name: "garlic", amount: "1 tsp", have: false, leftOut: "", duplicate: false },
    ]);
    expect(result.notFitting).toBe(2);
    expect(readPasted("a\nb", [], -1)).toMatchObject({ rows: [], notFitting: 2 });
  });

  it("puts left-out words back on the name", () => {
    expect(putBack({ name: "garlic", amount: "6 cloves", have: false, leftOut: "minced", duplicate: false })).toMatchObject({ name: "garlic minced", leftOut: "" });
  });

  it("keeps the full cleaned lines for the recipe, preparation words included", () => {
    expect(recipeLines("* ▢6 cloves [garlic](https://example.com/garlic) minced\n\n▢\nFor the sauce:")).toBe("6 cloves garlic minced\nFor the sauce:");
  });

  it("cleans text pasted into the recipe: checkboxes, bullets and link addresses only", () => {
    expect(cleanRecipePaste("* ▢1/2 lb [pork belly](https://example.com/pork)\n▢ Bake at 180°C for 1½ hours.\n• Serve.\n1. Mix — then rest")).toBe(
      "1/2 lb pork belly\nBake at 180°C for 1½ hours.\nServe.\n1. Mix — then rest",
    );
  });
});
