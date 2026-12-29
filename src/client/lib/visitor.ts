// Which areas of Handa someone has, and who used this app last, so that pages
// without that answer (loading, messages) can already show the right header.

import type { Visitor } from "../../shared/api";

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

/** Undefined after a full page load: then this tab's storage may still know. */
let last: Visitor | null | undefined;

/** This tab's storage. Reading it throws where the browser blocks it. No DOM types here, so the tests can use this file. */
function tabStorage(): { getItem(key: string): string | null; setItem(key: string, value: string): void; removeItem(key: string): void } {
  return (globalThis as unknown as { sessionStorage: ReturnType<typeof tabStorage> }).sessionStorage;
}

/** Only what the header needs, whatever else came with it. */
function headerPart({ me, kitchen, isAdmin }: Visitor): Visitor {
  return { me: { id: me.id, name: me.name }, kitchen, isAdmin };
}

function readStored(): Visitor | null {
  try {
    const value = JSON.parse(tabStorage().getItem(STORAGE_KEY) ?? "null") as Partial<Visitor> | null;
    const { me, kitchen, isAdmin } = value ?? {};
    const whole = typeof me?.id === "string" && typeof me.name === "string" && typeof kitchen === "boolean" && typeof isAdmin === "boolean";
    return whole ? headerPart({ me, kitchen, isAdmin }) : null;
  } catch {
    return null;
  }
}

/** Also for the next full page load in this tab, such as the one to Admin. Null: nobody, so nothing stays. */
export function rememberVisitor(visitor: Visitor | null): void {
  last = visitor;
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
