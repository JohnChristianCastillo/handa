import { describe, expect, it } from "vitest";
import { addAmounts, scaleAmount, type Scale } from "../src/shared/amounts";

const SCALE_EXAMPLES: [text: string, scale: Scale, shown: string][] = [
  ["500 g", "2", "1000 g"],
  ["500g", "2", "1000 g"],
  ["125 g", "0.5", "62.5 g"],
  ["0,5 l", "3", "1,5 l"],
  ["1.5 cups", "2", "3 cups"],
  ["1/2 cup", "2", "1 cup"],
  ["1 1/2 cups", "3", "4 1/2 cups"],
  ["1½ cups", "0.5", "3/4 cups"],
  ["½ tsp", "3", "1 1/2 tsp"],
  ["1/3 cup", "0.5", "1/6 cup"],
  ["1/3 cup", "3", "1 cup"],
  ["1", "0.5", "1/2"],
  ["5", "0.5", "2 1/2"],
  ["2-3 cloves", "2", "4-6 cloves"],
  ["2 to 3 cloves", "0.5", "1-1 1/2 cloves"],
  ["2 tot 3 teentjes", "2", "4-6 teentjes"],
  ["2 x 400 g", "2", "4 x 400 g"],
  ["1 (14 oz) can", "3", "3 (14 oz) can"],
  ["2 large", "2", "4 large"],
  ["1 kg", "0.5", "0.5 kg"],
  ["1 el", "0.5", "1/2 el"],
  ["a pinch", "3", "a pinch"],
  ["to taste", "2", "to taste"],
  ["naar smaak", "2", "naar smaak"],
  ["1 cup + 2 tbsp", "2", "2x (1 cup + 2 tbsp)"],
  ["about 200 g", "0.5", "1/2x (about 200 g)"],
  ["1.000 g", "2", "2x (1.000 g)"],
  ["1,250 kg", "2", "2x (1,250 kg)"],
  ["0.125 l", "2", "0.25 l"],
  ["1/0 cup", "2", "2x (1/0 cup)"],
  ["500 g", "1", "500 g"],
  ["1½ cups", "1", "1½ cups"],
];

const ADD_EXAMPLES: [amounts: (string | null)[], shown: string][] = [
  [["200 g", "300 g"], "500 g"],
  [["200 g", "300G"], "500 g"],
  [["1", "2", "1"], "4"],
  [["1/2 cup", "1/4 cup"], "3/4 cup"],
  [["1/3 cup", "1/3 cup", "1/3 cup"], "1 cup"],
  [["0,5 l", "1 l"], "1,5 l"],
  [["1 cup", "5 tsp"], "1 cup + 5 tsp"],
  [["500 g", "1 kg"], "500 g + 1 kg"],
  [["200 g", "1 tbsp", "50 g"], "250 g + 1 tbsp"],
  [["1 clove", "2 cloves"], "1 clove + 2 cloves"],
  [["2-3 cloves", "2 cloves"], "2-3 cloves + 2 cloves"],
  [["2-3", "2-3"], "2-3 + 2-3"],
  [["to taste", "To taste"], "to taste"],
  [["2 x 400 g", "1 x 400 g"], "3 x 400 g"],
  [["1 cup + 2 tbsp", "1 cup"], "1 cup + 2 tbsp + 1 cup"],
  [["1 tbsp.", "2 tbsp"], "3 tbsp."],
  [["2", null], "2 + some"],
  [[null, null], ""],
  [["1½ cups"], "1½ cups"],
  [["1.000 g", "200 g"], "1.000 g + 200 g"],
  [["1/2 cup", "0.25 cup"], "0.75 cup"],
];

describe("scaling an amount", () => {
  it.each(SCALE_EXAMPLES)("%s times %s is %s", (text, scale, shown) => {
    expect(scaleAmount(text, scale)).toBe(shown);
  });
});

describe("adding up amounts", () => {
  it.each(ADD_EXAMPLES)("%j is %s", (amounts, shown) => {
    expect(addAmounts(amounts, "some")).toBe(shown);
  });
});
