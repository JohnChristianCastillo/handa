// The browser side of the recipe pages: finding a recipe and the downloaded file.

import { describe, expect, it } from "vitest";
import type { OwnRecipe, OwnRecipeSummary } from "../src/shared/api";
import { FILE_COLOURS, FILE_VERSION, recipeFile } from "../src/client/lib/recipeFile";
import { canAddToParty, filterRecipes, myIngredientNames, type RecipeFilter } from "../src/client/lib/recipes";
import { RECIPE_LEVELS, type RecipeLevel } from "../src/shared/rules";
import everydayCss from "../src/client/themes/everyday/theme.css?raw";

const ana = { id: "ana", name: "Ana" };
const ben = { id: "ben", name: "Ben" };

function summary(name: string, ingredientNames: string[], over: Partial<OwnRecipeSummary> = {}): OwnRecipeSummary {
  return { id: name, name, course: "main", owner: ana, sharedWith: "me", ingredientNames, hasPhoto: false, photoId: null, updatedAt: 1, ...over };
}

describe("finding a recipe", () => {
  const recipes = [
    summary("Crème brûlée", ["Cream", "Eggs"], { course: "dessert" }),
    summary("Chicken adobo", ["Chicken thighs", "Soy sauce", "Garlic"]),
    summary("Garlic rice", ["Rice", "garlic "], { course: "side", owner: ben, sharedWith: "everyone" }),
  ];
  const find = (filter: Partial<RecipeFilter>) =>
    filterRecipes(recipes, { text: "", course: "", mineOnly: false, ...filter }, "ana").map((recipe) => recipe.name);

  it("looks at names and ingredients, without capitals and accents", () => {
    expect(find({ text: "GARLIC" })).toEqual(["Chicken adobo", "Garlic rice"]);
    expect(find({ text: "creme" })).toEqual(["Crème brûlée"]);
    expect(find({ text: "  " })).toHaveLength(3);
  });

  it("wants every word, in any order", () => {
    expect(find({ text: "soy adobo" })).toEqual(["Chicken adobo"]);
    expect(find({ text: "soy rice" })).toEqual([]);
  });

  it("filters on course and on mine", () => {
    expect(find({ course: "side" })).toEqual(["Garlic rice"]);
    expect(find({ mineOnly: true })).toEqual(["Crème brûlée", "Chicken adobo"]);
    expect(find({ mineOnly: true, text: "garlic" })).toEqual(["Chicken adobo"]);
  });

  it("suggests the ingredients of my own recipes once", () => {
    const more = [...recipes, summary("Aioli", ["garlic", "Eggs"])];
    expect(myIngredientNames(more, "ana")).toEqual(["Chicken thighs", "Cream", "Eggs", "Garlic", "Soy sauce"]);
  });
});

describe("adding to a party", () => {
  it("is offered for my own recipes and those shared with everyone", () => {
    const offered = (owner: typeof ana, sharedWith: RecipeLevel) => canAddToParty({ owner, sharedWith }, "ana");
    expect(RECIPE_LEVELS.map((level) => offered(ana, level))).toEqual([true, true, true]);
    expect([offered(ben, "kitchen"), offered(ben, "everyone")]).toEqual([false, true]);
  });
});

describe("the downloaded file", () => {
  let seq = 0;
  function recipe(over: Partial<OwnRecipe>): OwnRecipe {
    seq++;
    return {
      id: `r${seq}`,
      name: `Recipe ${seq}`,
      course: "main",
      owner: ana,
      sharedWith: "me",
      url: null,
      body: null,
      serves: null,
      ingredients: [],
      photoId: null,
      createdAt: 1,
      updatedAt: 1,
      ...over,
    };
  }
  const PIXEL = "data:image/jpeg;base64,AAAA";
  const make = (recipes: OwnRecipe[], photos: [string, string][] = []) => recipeFile(recipes, new Map(photos), "Ana", "2026-12-28", 0);
  const dataIn = (html: string) => {
    const json = /<script type="application\/json" id="handa-recipes">(.*?)<\/script>/s.exec(html)![1]!;
    return JSON.parse(json) as { version: number; recipes: Record<string, unknown>[] };
  };

  it("shows typed HTML as plain text everywhere", () => {
    const evil = "<script>alert(1)</script>";
    const body = 'Stir.</script><img src=x onerror="alert(2)">';
    const html = make([recipe({ name: evil, body, serves: evil, ingredients: [{ id: "i", name: evil, amount: "<b>1</b>" }] })]);
    expect(html).toContain("<h2>&lt;script&gt;alert(1)&lt;/script&gt;</h2>");
    expect(html).toContain("Stir.&lt;/script&gt;&lt;img src=x onerror=&quot;alert(2)&quot;&gt;");
    // The only script element is the data, and nothing typed can close it.
    expect(html.match(/<script/gi)).toHaveLength(1);
    expect(html.match(/<\/script/gi)).toHaveLength(1);
    expect(html).not.toContain("<img");
    expect(html).not.toContain("<b>");
    expect(dataIn(html).recipes[0]).toMatchObject({ name: evil, body });
  });

  it("makes links only of web addresses", () => {
    const html = make([recipe({ url: "https://example.com/a?b=1&c=2" }), recipe({ url: "javascript:alert(1)" })]);
    expect(html).toContain('<a href="https://example.com/a?b=1&amp;c=2"');
    expect(html).not.toContain('href="javascript:');
  });

  it("holds each photo once and says which one is missing", () => {
    const [soup, pie, tea] = [recipe({ name: "Soup", photoId: "p1" }), recipe({ name: "Pie", photoId: "p2" }), recipe({ name: "Tea" })];
    const html = make([soup, pie, tea], [[soup.id, PIXEL]]);
    expect(html.split(PIXEL)).toHaveLength(2);
    expect(html).toContain("Photos that could not be saved: Pie");
    expect(dataIn(html).recipes.map((one) => one["photo"])).toEqual(["photo-1", null, null]);
    expect(make([soup, tea], [[soup.id, PIXEL]])).not.toContain("could not be saved");
  });

  it("lists every recipe, carries a version and loads nothing", () => {
    const html = make([recipe({ name: "Soup", serves: "4", ingredients: [{ id: "i", name: "Leek", amount: "2" }] }), recipe({ name: "Pie" })]);
    expect(html).toContain('<a href="#recipe-1">Soup</a>');
    expect(html).toContain('<a href="#recipe-2">Pie</a>');
    expect(html).toContain("<strong>2</strong> Leek");
    expect(html).toContain("Main, Serves 4");
    expect(dataIn(html).version).toBe(FILE_VERSION);
    expect(html).not.toMatch(/<link|@import|url\(|src="(?!data:)/);
  });

  it("uses the Everyday theme's colours", () => {
    const token = (name: string) => new RegExp(`--hd-${name}:\\s*([^;]+);`).exec(everydayCss)?.[1]?.trim().toLowerCase();
    expect(FILE_COLOURS).toEqual({
      surface: token("surface"),
      ink: token("ink"),
      inkMuted: token("ink-muted"),
      line: token("line"),
      primary: token("primary"),
    });
  });
});
