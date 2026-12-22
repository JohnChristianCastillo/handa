import type { Idea, PersonRef, ShoppingItem } from "../../shared/api";
import { joinList, t } from "../i18n";
import { ideasByCourse } from "./party";

/** Marks sent but not answered yet: item id to bought or not. */
export type PendingMarks = Readonly<Record<string, boolean>>;

/** The items as they will be once the pending marks are saved, so a tap shows at once. */
export function withMarks(items: readonly ShoppingItem[], marks: PendingMarks, me: PersonRef, now: number): ShoppingItem[] {
  return items.map((item) => {
    const bought = marks[item.id];
    if (bought === undefined || bought === (item.boughtAt !== null)) return item;
    return bought ? { ...item, boughtBy: me, boughtAt: now } : { ...item, boughtBy: null, boughtAt: null };
  });
}

/** Items of one dish, or of no dish (`dish: null`, "Other things"). */
export interface ItemGroup {
  dish: { id: string; name: string } | null;
  items: ShoppingItem[];
}

export interface ShoppingSections {
  /** Items without a dish and ingredients of dishes someone makes, by dish in the order of the party page. */
  toBuy: ItemGroup[];
  /** Ingredients of dishes nobody makes yet, that nobody is getting either. Not counted in the tab. */
  waiting: ItemGroup[];
  /** Everything that is there, most recent first. */
  gotIt: ShoppingItem[];
}

/** Groups items by dish in the order of the party page; items without a dish come last. Oldest first in a group. */
function groupByDish(items: readonly ShoppingItem[], ideas: readonly Idea[]): ItemGroup[] {
  const order = ideasByCourse(ideas).flatMap(([, list]) => list.map((idea) => idea.id));
  const rank = (item: ShoppingItem) => {
    const index = item.dish ? order.indexOf(item.dish.id) : -1;
    return index === -1 ? order.length : index;
  };
  const groups: ItemGroup[] = [];
  for (const item of [...items].sort((a, b) => rank(a) - rank(b) || a.createdAt - b.createdAt)) {
    const last = groups[groups.length - 1];
    if (last && last.dish?.id === item.dish?.id) last.items.push(item);
    else groups.push({ dish: item.dish, items: [item] });
  }
  return groups;
}

/** Waiting for a cook: an ingredient of a dish nobody makes yet, that nobody is getting. */
function isWaiting(item: ShoppingItem, cooked: ReadonlySet<string>): boolean {
  return item.boughtAt === null && item.dish !== null && !cooked.has(item.dish.id) && item.gettingBy === null;
}

function cookedDishes(ideas: readonly Idea[]): Set<string> {
  return new Set(ideas.filter((idea) => idea.cooks.length > 0).map((idea) => idea.id));
}

export function splitItems(items: readonly ShoppingItem[], ideas: readonly Idea[]): ShoppingSections {
  const cooked = cookedDishes(ideas);
  const open = items.filter((item) => item.boughtAt === null);
  return {
    toBuy: groupByDish(open.filter((item) => !isWaiting(item, cooked)), ideas),
    waiting: groupByDish(open.filter((item) => isWaiting(item, cooked)), ideas),
    gotIt: items.filter((item) => item.boughtAt !== null).sort((a, b) => (b.boughtAt ?? 0) - (a.boughtAt ?? 0)),
  };
}

/** The number in the tab: everything on "To buy", also when someone is getting it. */
export function toBuyCount(items: readonly ShoppingItem[], ideas: readonly Idea[]): number {
  const cooked = cookedDishes(ideas);
  return items.filter((item) => item.boughtAt === null && !isWaiting(item, cooked)).length;
}

/** The ingredients of one dish, oldest first, and how many of them are there. */
export function dishIngredients(items: readonly ShoppingItem[], dishId: string): { items: ShoppingItem[]; have: number } {
  const list = items.filter((item) => item.dish?.id === dishId).sort((a, b) => a.createdAt - b.createdAt);
  return { items: list, have: list.filter((item) => item.boughtAt !== null).length };
}

/**
 * "Added by Marco", or "Rosa has it" once it is there. With `withDish`, the
 * dish comes first: "For Chicken adobo, added by Marco". What you added
 * yourself needs no line: empty, or only "For Chicken adobo".
 */
export function itemLine(item: ShoppingItem, meId: string, withDish: boolean): string {
  const dish = withDish ? item.dish?.name : undefined;
  if (item.boughtBy) {
    if (item.boughtBy.id === meId) return dish ? t("shopping.forYouHaveIt", { dish }) : t("shopping.youHaveIt");
    const name = item.boughtBy.name;
    return dish ? t("shopping.forHasIt", { dish, name }) : t("shopping.hasIt", { name });
  }
  if (item.addedBy.id === meId) return dish ? t("shopping.for", { dish }) : "";
  const name = item.addedBy.name;
  return dish ? t("shopping.forAddedBy", { dish, name }) : t("shopping.addedBy", { name });
}

/** What deleting a dish does to its ingredients: free ones go, the others stay without the dish. */
export function deleteIngredientsText(items: readonly ShoppingItem[]): string {
  const kept = items.some((item) => item.boughtAt !== null || item.gettingBy !== null);
  return kept ? t("confirm.deleteIngredientsKept") : t("confirm.deleteIngredients");
}

/** How ingredients match: on the name alone, ignoring upper and lower case and extra spaces. */
export function matchKey(name: string): string {
  return name.trim().replace(/\s+/g, " ").toLowerCase();
}

/** The names to suggest: every ingredient name in the party once, in the spelling used first, by name. */
export function ingredientNames(items: readonly ShoppingItem[]): string[] {
  const byKey = new Map<string, string>();
  for (const item of [...items].sort((a, b) => a.createdAt - b.createdAt)) {
    const key = matchKey(item.name);
    if (!byKey.has(key)) byKey.set(key, item.name);
  }
  return [...byKey.values()].sort((a, b) => a.localeCompare(b));
}

/** Items with the same name, shown as one row. */
export interface MergedItems {
  key: string;
  /** In the spelling used first. */
  name: string;
  /** In list order. */
  items: ShoppingItem[];
  /** "1 cup + 5 tsp": the amounts in list order, never added up. Empty when none has one. */
  amounts: string;
  /** The names of the dishes they are for, each once, in list order. */
  dishes: string[];
}

/**
 * Merges items with the same name into one row each, sorted by name. Only a
 * way of looking at the list: the items themselves stay as they are.
 */
export function mergeItems(items: readonly ShoppingItem[]): MergedItems[] {
  const byKey = new Map<string, ShoppingItem[]>();
  for (const item of items) {
    const key = matchKey(item.name);
    const list = byKey.get(key);
    if (list) list.push(item);
    else byKey.set(key, [item]);
  }
  const rows = [...byKey].map(([key, list]): MergedItems => {
    const first = list.reduce((oldest, item) => (item.createdAt < oldest.createdAt ? item : oldest));
    const dishes = [...new Map(list.flatMap((item) => (item.dish ? [[item.dish.id, item.dish.name] as const] : []))).values()];
    const amounts = list.flatMap((item) => (item.amount ? [item.amount] : [])).join(" + ");
    return { key, name: first.name, items: list, amounts, dishes };
  });
  return rows.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }) || a.key.localeCompare(b.key));
}

/** The line under a merged row: "For Chicken adobo and Pancit", and who has it once it is there. */
export function mergedLine(row: MergedItems, meId: string): string {
  const dish = row.dishes.length > 0 ? joinList(row.dishes) : undefined;
  if (!row.items.every((item) => item.boughtBy)) return dish ? t("shopping.for", { dish }) : "";
  const people = [...new Map(row.items.map((item) => [item.boughtBy!.id, item.boughtBy!])).values()];
  if (people.length === 1) {
    // One person: the same words as a single item, with all its dishes.
    const item = { ...row.items[0]!, dish: dish ? { id: "", name: dish } : null };
    return itemLine(item, meId, dish !== undefined);
  }
  // You come last, so the line never starts with a small "you".
  people.sort((a, b) => Number(a.id === meId) - Number(b.id === meId));
  const names = joinList(people.map((person) => (person.id === meId ? t("shopping.you") : person.name)));
  return dish ? t("shopping.forHaveIt", { dish, names }) : t("shopping.haveIt", { names });
}
