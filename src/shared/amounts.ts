// Scaling and adding up ingredient amounts. Amounts are free text ("1 1/2 cups").
// Exact fractions, no unit conversion, and never a silently wrong number:
// what cannot be read safely is shown as "2x (1 cup + 2 tbsp)" or joined with " + ".

interface Fraction {
  n: number;
  d: number;
}

/** How a number was written, so the answer is written the same way. */
type Kind = "fraction" | "whole" | "comma" | "point";

interface ReadNumber {
  value: Fraction;
  kind: Kind;
}

export interface ReadAmount {
  low: ReadNumber;
  /** The end of a range such as "2-3 cloves". */
  high: ReadNumber | null;
  /** The text after the number: "cups", "(14 oz) can". */
  rest: string;
}

/** The factors people can choose. Text, so that 0.5 is never a rounding question. */
export const SCALES = ["0.5", "1", "2", "3"] as const;
export type Scale = (typeof SCALES)[number];

const GLYPHS: Record<string, string> = {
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
const METRIC = /^(?:mg|g|gr|gram|grams|kg|kilo|kilos|ml|cl|dl|l|liter|liters|litre|litres)$/i;
const NUM = String.raw`\d+ \d+/\d+|\d+/\d+|\d+(?:[.,]\d+)?`;
const START = new RegExp(`^(${NUM})(?: ?(?:-|to|tot) ?(${NUM}))?(?![\\d/.,]*\\d)`, "i");
const HAS_NUMBER = /[\d½⅓⅔¼¾⅕⅖⅗⅘⅙⅚⅛⅜⅝⅞]/;

function gcd(a: number, b: number): number {
  return b ? gcd(b, a % b) : a;
}

function frac(n: number, d: number): Fraction {
  return { n: n / gcd(n, d), d: d / gcd(n, d) };
}

const times = (a: Fraction, b: Fraction) => frac(a.n * b.n, a.d * b.d);
const plus = (a: Fraction, b: Fraction) => frac(a.n * b.d + b.n * a.d, a.d * b.d);

const FACTORS: Record<Scale, Fraction> = { "0.5": frac(1, 2), "1": frac(1, 1), "2": frac(2, 1), "3": frac(3, 1) };

function tidy(text: string): string {
  return text
    .normalize("NFC")
    .replace(/(\d)?\s*([½⅓⅔¼¾⅕⅖⅗⅘⅙⅚⅛⅜⅝⅞])/g, (_, d: string | undefined, f: string) => (d ? `${d} ` : "") + GLYPHS[f])
    .replace(/⁄/g, "/")
    .replace(/[–—]/g, "-")
    .replace(/\s+/g, " ")
    .trim();
}

function readNumber(text: string): ReadNumber | null {
  const parts = /^(?:(\d+) )?(\d+)\/(\d+)$/.exec(text);
  if (parts) {
    const d = Number(parts[3]);
    return d === 0 ? null : { value: frac(Number(parts[1] ?? 0) * d + Number(parts[2]), d), kind: "fraction" };
  }
  // "1.000" is a thousand in Dutch and one in English: do not guess.
  if (/^[1-9]\d{0,2}[.,]\d{3}$/.test(text)) return null;
  const [whole = "", decimals] = text.split(/[.,]/);
  if (decimals === undefined) return { value: frac(Number(whole), 1), kind: "whole" };
  return { value: frac(Number(whole + decimals), 10 ** decimals.length), kind: text.includes(",") ? "comma" : "point" };
}

/** The number (or range) at the start and the rest, or null when it cannot be read safely. */
export function readAmount(text: string): ReadAmount | null {
  const clean = tidy(text);
  const match = START.exec(clean);
  if (!match) return null;
  const low = readNumber(match[1]!);
  const high = match[2] ? readNumber(match[2]) : null;
  if (!low || (match[2] && !high)) return null;
  const rest = clean.slice(match[0].length).trim();
  // A second quantity ("1 cup + 2 tbsp") would stay behind. Fine: "x 400 g", "(14 oz) can".
  const outside = rest.replace(/^x ?\d+(?:[.,]\d+)?/i, "").replace(/\([^)]*\)/g, "");
  if (/\d/.test(outside)) return null;
  return { low, high, rest };
}

function show(value: Fraction, kinds: ReadonlySet<Kind>, rest: string): string {
  if (value.d === 1) return String(value.n);
  const decimal = kinds.has("comma") || kinds.has("point") || METRIC.test(rest.replace(/\.$/, ""));
  if (!decimal && [2, 3, 4, 5, 6, 8, 16].includes(value.d)) {
    const whole = Math.floor(value.n / value.d);
    return `${whole ? `${whole} ` : ""}${value.n % value.d}/${value.d}`;
  }
  const text = String(Math.max(0.01, Math.round((value.n / value.d) * 100) / 100));
  return kinds.has("comma") ? text.replace(".", ",") : text;
}

/** "1 1/2 cups" times 2 is "3 cups". Amounts without any digit stay as they are. */
export function scaleAmount(text: string, scale: Scale): string {
  if (scale === "1" || !HAS_NUMBER.test(text)) return text;
  const read = readAmount(text);
  if (!read) return `${scale === "0.5" ? "1/2" : scale}x (${text})`;
  const factor = FACTORS[scale];
  const kinds = new Set<Kind>([read.low.kind, ...(read.high ? [read.high.kind] : [])]);
  const low = show(times(read.low.value, factor), kinds, read.rest);
  const high = read.high ? `-${show(times(read.high.value, factor), kinds, read.rest)}` : "";
  return `${low}${high}${read.rest ? ` ${read.rest}` : ""}`;
}

/**
 * Adds up amounts whose text after the number is the same, ignoring case, spaces
 * and a full stop at the end. Everything else is joined: "500 g + 1 tbsp".
 * `some` is the word for an ingredient without an amount, next to ones that have one.
 */
export function addAmounts(amounts: readonly (string | null)[], some: string): string {
  /** `text` is shown as it is; without it, `sum` is. */
  interface Group {
    text: string | null;
    sum?: { value: Fraction; kinds: Set<Kind>; rest: string };
  }
  const groups = new Map<string, Group>();
  let empty = false;
  for (const text of amounts) {
    if (!text) {
      empty = true;
      continue;
    }
    const read = readAmount(text);
    // Ranges and unreadable amounts are never added up. "to taste" twice shows once.
    if (!read || read.high) {
      const plain = !/\d/.test(tidy(text));
      const key = plain ? `text:${text.trim().toLowerCase()}` : `own:${groups.size}`;
      if (!groups.has(key)) groups.set(key, { text: text.trim() });
      continue;
    }
    const key = `sum:${read.rest.toLowerCase().replace(/\.$/, "")}`;
    const group = groups.get(key);
    if (group?.sum) {
      group.sum.value = plus(group.sum.value, read.low.value);
      group.sum.kinds.add(read.low.kind);
      group.text = null;
    } else {
      groups.set(key, { text: text.trim(), sum: { value: read.low.value, kinds: new Set([read.low.kind]), rest: read.rest } });
    }
  }
  const parts = [...groups.values()].map(({ text, sum }) => {
    if (text !== null || !sum) return text ?? "";
    return `${show(sum.value, sum.kinds, sum.rest)}${sum.rest ? ` ${sum.rest}` : ""}`;
  });
  if (parts.length === 0) return "";
  return parts.concat(empty ? [some] : []).join(" + ");
}
