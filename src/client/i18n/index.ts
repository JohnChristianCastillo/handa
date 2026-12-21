import { en, type StringKey } from "./en";

export type { StringKey };

/** Looks up a string and fills `{name}` placeholders from `params`. */
export function t(key: StringKey, params?: Record<string, string | number>): string {
  const text: string = en[key];
  if (!params) {
    return text;
  }
  return text.replace(/\{(\w+)\}/g, (match, name: string) => (name in params ? String(params[name]) : match));
}

/** "a", "a and b", "a, b and c". */
export function joinList(items: readonly string[], word: "and" | "or" = "and"): string {
  if (items.length <= 1) return items[0] ?? "";
  return `${items.slice(0, -1).join(", ")} ${t(word === "and" ? "common.and" : "common.or")} ${items.at(-1)}`;
}
