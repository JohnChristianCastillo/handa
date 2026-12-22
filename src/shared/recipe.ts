// Recipe links and text, checked the same way in the browser and the Worker.
// Links are never fetched: they are only checked, stored and opened by the reader.

import { LIMITS } from "./rules";

const SCHEME = /^([a-z][a-z0-9+.-]*):/i;

/**
 * A typed recipe link as a full web address, or null when it is not one.
 * "example.com/soup" gets "https://" in front. Only http and https are
 * accepted, so javascript:, data: and the like are refused.
 */
export function normaliseRecipeUrl(input: string): string | null {
  let text = input.trim();
  const scheme = SCHEME.exec(text);
  // In "example.com:8080/soup" the colon starts a port, not a scheme.
  if (scheme && !/^\d/.test(text.slice(scheme[0].length))) {
    if (!/^https?$/i.test(scheme[1]!)) return null;
  } else {
    text = `https://${text.replace(/^\/\//, "")}`;
  }
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (url.username || url.password) return null;
  // A web address has a dot inside its host name: "soup" alone is not one.
  const host = url.hostname;
  if (!host.includes(".") || host.startsWith(".") || host.endsWith(".")) return null;
  if (url.href.length > LIMITS.recipeUrl) return null;
  return url.href;
}

/** Typed recipe text with Windows line ends made plain and the ends trimmed; null when empty. */
export function normaliseRecipeBody(input: string): string | null {
  const text = input.replace(/\r\n?/g, "\n").trim();
  return text ? text : null;
}

/** "allrecipes.com" for "Open recipe on allrecipes.com". */
export function recipeSite(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}
