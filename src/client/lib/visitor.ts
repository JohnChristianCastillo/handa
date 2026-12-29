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

let last: Visitor | null = null;

export function rememberVisitor(visitor: Visitor | null): void {
  last = visitor;
}

/** The last known visitor, when they have a switch to show. */
export function rememberedVisitor(): Visitor | null {
  return last && areasOf(last).length > 1 ? last : null;
}
