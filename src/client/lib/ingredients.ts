// Reading an ingredient list pasted from a recipe website: one row per line,
// with the amount and the name apart. Runs in the browser only; no DOM types,
// so the workerd tests can import it.

import { matchKey } from "../../shared/names";

/** A line is cut to this length before it is read. */
export const MAX_LINE = 300;

const FRACTIONS: Record<string, string> = {
  "½": "1/2",
  "⅓": "1/3",
  "⅔": "2/3",
  "¼": "1/4",
  "¾": "3/4",
  "⅕": "1/5",
  "⅖": "2/5",
  "⅗": "3/5",
  "⅘": "4/5",
  "⅙": "1/6",
  "⅚": "5/6",
  "⅛": "1/8",
  "⅜": "3/8",
  "⅝": "5/8",
  "⅞": "7/8",
};

/** One pasted line without bullets, checkboxes, links and odd characters. */
export function cleanLine(line: string): string {
  let s = line.slice(0, MAX_LINE).normalize("NFC");
  s = s.replace(/!?\[([^\]]*)\]\([^)\s]*\)/g, "$1"); // [garlic](https://...) becomes garlic
  s = s.replace(/https?:\/\/\S+/g, "");
  s = s.replace(/(\d)?\s*([½⅓⅔¼¾⅕⅖⅗⅘⅙⅚⅛⅜⅝⅞])/g, (_, d: string | undefined, f: string) => (d ? `${d} ` : "") + FRACTIONS[f]);
  s = s.replace(/⁄/g, "/").replace(/[‘’]/g, "'").replace(/[–—]/g, "-");
  s = s.replace(/[^\p{L}\p{M}\p{N}\s/.,:()'&%+-]/gu, " "); // ▢ ☐ • * and emoji go
  s = s.replace(/^[\s\-.,:+]+/, "").replace(/^\d+[.)]\s+(?=\S)/, ""); // "- " and "1. " at the start
  return s.replace(/\s+/g, " ").replace(/\s+([,.)])/g, "$1").trim();
}

const UNITS =
  "oz|ounces?|lbs?|pounds?|kg|kilos?|g|gr|grams?|gram|mg|ml|cl|dl|l|liters?|litres?|liter|cups?|tbsps?|tbs|tablespoons?|tsps?|teaspoons?|fl oz|pints?|quarts?" +
  "|pieces?|pcs?|cloves?|heads?|bunch(?:es)?|stalks?|sticks?|slices?|sprigs?|leaves|leaf|cans?|tins?|jars?|bottles?|bags?|packs?|packets?|packages?|boxes|box|handfuls?|pinch(?:es)?|dash(?:es)?|cubes?" +
  "|small|medium|large|el|tl|eetlepels?|theelepels?|kopjes?|stuks?|teentjes?|tenen|teen|blikjes?|blik|flesjes?|fles|potjes?|zakjes?|pakjes?|bosjes?|bos|takjes?|snufjes?|snuf|sneetjes?|plakjes?|handvol|kleine?|middelgrote|grote?";
const NUM = "\\d+(?:[.,]\\d+)?(?: \\d+/\\d+|/\\d+)?";
const AMOUNT = new RegExp(
  `^(${NUM}(?: ?(?:-|to|tot|x) ?${NUM})?(?: ?\\([^)]*\\))?(?: ?(?:${UNITS})\\b\\.?(?! ?/))*)(?: (?:of|van))? +(?=\\S)`,
  "i",
);

// What to do with an ingredient, not what to buy. Only cut when it is not the first word.
const PREP =
  "sliced|slices|chopped|minced|diced|julienned|peeled|crushed|grated|shredded|cubed|halved|quartered|trimmed|deveined|boiled|cooked|beaten|melted|softened|drained|rinsed|washed|dissolved|divided|soaked|toasted|cut|torn|mashed|pounded|separated|reserved|optional" +
  "|(?:thinly|finely|roughly|coarsely|freshly|lightly) \\p{L}+|for|to taste|as needed|at room temperature|plus more|or more" +
  "|gesneden|gehakt|fijngehakt|fijngesneden|geperst|geraspt|gepeld|geschild|gesmolten|in (?:blokjes|plakjes|ringen|stukjes|reepjes|schijfjes)|naar smaak|voor";
const PREP_AT = new RegExp(`(?:,? +|, *|\\()(?:${PREP})(?![\\p{L}])`, "iu");

export interface ReadIngredient {
  amount: string;
  name: string;
  /** The preparation words cut from the name, such as "minced". */
  leftOut: string;
}

export type ReadLine = ReadIngredient | { heading: string };

export function isHeading(line: ReadLine): line is { heading: string } {
  return "heading" in line;
}

/** One line: an ingredient, a heading ("For the sauce:"), or null when there is nothing to read. */
export function parseLine(line: string): ReadLine | null {
  const text = cleanLine(line);
  if (!/\p{L}/u.test(text)) return null;
  if (text.endsWith(":")) return { heading: text.slice(0, -1) };
  const match = AMOUNT.exec(text);
  let amount = match ? match[1]!.trim() : "";
  let name = match ? text.slice(match[0].length) : text;
  let leftOut = "";
  const prep = PREP_AT.exec(name);
  if (prep && prep.index > 0) {
    leftOut = name
      .slice(prep.index)
      .replace(/^[\s,(]+/, "")
      .replace(/\)$/, "");
    name = name.slice(0, prep.index);
  }
  if (!amount && /^(to taste|naar smaak)/i.test(leftOut)) [amount, leftOut] = [leftOut, ""];
  return { amount, name: name.replace(/[\s,.]+$/, ""), leftOut };
}

export function splitLines(text: string): string[] {
  return text.split(/\r\n?|\n/);
}

export function parseList(text: string): ReadLine[] {
  return splitLines(text)
    .map(parseLine)
    .filter((line): line is ReadLine => line !== null);
}

/** Two or more lines with something on them: pasting that into an ingredient field reads it as a list. */
export function isList(text: string): boolean {
  return splitLines(text).filter((line) => line.trim() !== "").length >= 2;
}

/** The cleaned full lines, preparation words included, for the recipe text. */
export function recipeLines(text: string): string {
  return splitLines(text)
    .map(cleanLine)
    .filter((line) => /\p{L}/u.test(line))
    .join("\n");
}

/** The full lines of a list below those of the lists read before it. */
export function addRecipeLines(before: string, text: string): string {
  const lines = recipeLines(text);
  return before ? `${before}\n${lines}` : lines;
}

/**
 * Text pasted into the recipe field: checkbox signs, bullets at the start of a
 * line and the address of a `[text](address)` link go; everything else stays.
 */
export function cleanRecipePaste(text: string): string {
  return splitLines(text)
    .map((line) =>
      line
        .replace(/!?\[([^\]]*)\]\([^)\s]*\)/g, "$1")
        .replace(/^(\s*)[•·◦▪‣*-]+\s+/u, "$1")
        .replace(/^(\s*)[▢☐☑☒□◻]\s*/u, "$1")
        .replace(/[▢☐☑☒□◻]/gu, "")
        .replace(/^(\s*)[•·◦▪‣*-]+\s+/u, "$1"),
    )
    .join("\n");
}

/** A read line as a row to check before it is added. */
export interface PastedRow {
  name: string;
  amount: string;
  have: boolean;
  /** Words cut from the name; "Put back" adds them again. */
  leftOut: string;
  /** Already on this dish's list before pasting: not added unless the person says so. */
  duplicate: boolean;
}

export interface ReadResult {
  rows: PastedRow[];
  /** Lines such as "For the sauce", not added. */
  headings: string[];
  /** Read rows beyond the room left on the dish. */
  notFitting: number;
}

/**
 * Reads a pasted list into rows for a dish that already lists `onList` and has
 * room for `room` more. The first rows fill the room; the rest only count. A
 * name twice in the text stays twice: recipes often need garlic in two places.
 */
export function readPasted(text: string, onList: readonly string[], room: number): ReadResult {
  const before = new Set(onList.map(matchKey));
  const rows: PastedRow[] = [];
  const headings: string[] = [];
  for (const line of parseList(text)) {
    if (isHeading(line)) {
      headings.push(line.heading);
      continue;
    }
    if (!line.name) continue;
    rows.push({ name: line.name, amount: line.amount, have: false, leftOut: line.leftOut, duplicate: before.has(matchKey(line.name)) });
  }
  const fit = Math.max(0, room);
  return { rows: rows.slice(0, fit), headings, notFitting: Math.max(0, rows.length - fit) };
}

/** "Put back": the left-out words join the name again. */
export function putBack(row: PastedRow): PastedRow {
  return { ...row, name: `${row.name} ${row.leftOut}`.trim(), leftOut: "" };
}
