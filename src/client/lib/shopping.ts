import type { PersonRef, ShoppingItem } from "../../shared/api";
import { t } from "../i18n";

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

/** Still to buy, oldest first; bought, most recently bought first. */
export function splitItems(items: readonly ShoppingItem[]): { toBuy: ShoppingItem[]; bought: ShoppingItem[] } {
  const toBuy = items.filter((item) => item.boughtAt === null).sort((a, b) => a.createdAt - b.createdAt);
  const bought = items.filter((item) => item.boughtAt !== null).sort((a, b) => (b.boughtAt ?? 0) - (a.boughtAt ?? 0));
  return { toBuy, bought };
}

/** The number in the tab: everything not bought yet, also when someone is getting it. */
export function toBuyCount(items: readonly ShoppingItem[]): number {
  return items.filter((item) => item.boughtAt === null).length;
}

/** "For Chicken adobo, added by Marco", or "Bought by Rosa" once bought. */
export function itemLine(item: ShoppingItem, meId: string): string {
  const who = (person: PersonRef) => (person.id === meId ? t("shopping.you") : person.name);
  if (item.boughtBy) {
    const name = who(item.boughtBy);
    return item.dish ? t("shopping.forBoughtBy", { dish: item.dish.name, name }) : t("shopping.boughtBy", { name });
  }
  const name = who(item.addedBy);
  return item.dish ? t("shopping.forAddedBy", { dish: item.dish.name, name }) : t("shopping.addedBy", { name });
}
