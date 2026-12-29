// Which areas of Handa someone has, and who used this app last, so that pages
// without that answer (loading, messages) can already show the right header.

import type { Visitor } from "../../shared/api";
import { toKitchenTheme, type KitchenTheme } from "../../shared/rules";

export type Area = "kitchen" | "parties" | "admin";

/** Everyone has Parties; Kitchen and Admin are extra. */
export function areasOf({ kitchen, isAdmin }: Pick<Visitor, "kitchen" | "isAdmin">): Area[] {
  return [...(kitchen ? (["kitchen"] as const) : []), "parties", ...(isAdmin ? (["admin"] as const) : [])];
}

/** The first page of an area. Without Kitchen, Parties is home. */
export function areaPath(area: Area, { kitchen }: Pick<Visitor, "kitchen">): string {
  if (area === "kitchen") return "/calendar";
  if (area === "admin") return "/admin";
  return kitchen ? "/parties" : "/";
}

/** The letter on the plate. */
export function firstLetter(name: string): string {
  return ([...name.trim()][0] ?? "").toLocaleUpperCase("en");
}

const STORAGE_KEY = "handa.visitor";
/** Not only for this tab: a new one then starts in the right look instead of changing into it. */
const THEME_KEY = "handa.kitchenTheme";

/** Undefined after a full page load: then this tab's storage may still know. */
let last: Visitor | null | undefined;

interface KeyStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}
/** This browser's storages. Reading them throws where the browser blocks it. No DOM types here, so the tests can use this file. */
const storages = globalThis as unknown as { sessionStorage: KeyStorage; localStorage: KeyStorage };
const tabStorage = () => storages.sessionStorage;

/** The look picked since the page was loaded. Answers kept from before that still name the one before it. */
let picked: { personId: string; theme: KitchenTheme } | null = null;

export function pickKitchenTheme(personId: string, theme: KitchenTheme): void {
  picked = { personId, theme };
}

function rememberKitchenTheme(theme: KitchenTheme | null): void {
  try {
    if (theme) storages.localStorage.setItem(THEME_KEY, theme);
    else storages.localStorage.removeItem(THEME_KEY);
  } catch {
    // Storage is unavailable: a new tab starts in the standard look.
  }
}

/** The look of the kitchen for this person, or the last known one while nobody is known yet. */
export function kitchenThemeFor(visitor: Visitor | null): KitchenTheme {
  if (visitor) return picked?.personId === visitor.me.id ? picked.theme : visitor.kitchenTheme;
  try {
    return toKitchenTheme(storages.localStorage.getItem(THEME_KEY));
  } catch {
    return "everyday";
  }
}

/** Only what the header needs, whatever else came with it. */
function headerPart({ me, kitchen, kitchenTheme, isAdmin }: Visitor): Visitor {
  return { me: { id: me.id, name: me.name }, kitchen, kitchenTheme, isAdmin };
}

function readStored(): Visitor | null {
  try {
    const value = JSON.parse(tabStorage().getItem(STORAGE_KEY) ?? "null") as Partial<Visitor> | null;
    const { me, kitchen, kitchenTheme, isAdmin } = value ?? {};
    const whole = typeof me?.id === "string" && typeof me.name === "string" && typeof kitchen === "boolean" && typeof isAdmin === "boolean";
    return whole ? headerPart({ me, kitchen, kitchenTheme: toKitchenTheme(kitchenTheme), isAdmin }) : null;
  } catch {
    return null;
  }
}

/** Also for the next full page load in this tab, such as the one to Admin. Null: nobody, so nothing stays. */
export function rememberVisitor(visitor: Visitor | null): void {
  last = visitor;
  rememberKitchenTheme(visitor?.kitchen ? kitchenThemeFor(visitor) : null);
  try {
    if (visitor) tabStorage().setItem(STORAGE_KEY, JSON.stringify(headerPart(visitor)));
    else tabStorage().removeItem(STORAGE_KEY);
  } catch {
    // Storage is unavailable: it is known until the next full page load.
  }
}

/** The last known visitor, when they have a switch to show. */
export function rememberedVisitor(): Visitor | null {
  if (last === undefined) last = readStored();
  return last && areasOf(last).length > 1 ? last : null;
}
