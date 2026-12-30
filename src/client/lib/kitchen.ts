// The kitchen's shopping list, worked out from its meals and hand-added items.
// No DOM types, so the tests can use it.

import { addAmounts, scaleAmount, type Scale } from "../../shared/amounts";
import type { KitchenItem, KitchenMark, KitchenMeal, KitchenResponse, PersonRef } from "../../shared/api";
import { addDays } from "../../shared/dates";
import { matchKey } from "../../shared/names";
import { joinList, t } from "../i18n";

/** For how many days to shop, today included. Text, as it is a choice and is stored on the device. */
export const SHOPPING_DAYS = ["1", "3", "7", "14"] as const;
export type ShoppingDays = (typeof SHOPPING_DAYS)[number];

export function isShoppingDays(value: string | null): value is ShoppingDays {
  return SHOPPING_DAYS.some((days) => days === value);
}

/** One ingredient of one meal, or one hand-added item. */
export interface KitchenPart {
  key: string;
  /** Names this part when ticking it. */
  ref: { mealId: string; ingredientId: string } | { itemId: string };
  name: string;
  /** With the meal's scale in it. */
  amount: string | null;
  /** The meal it is for; null for a hand-added item. */
  meal: string | null;
  item: KitchenItem | null;
  gotBy: PersonRef | null;
}

/** Everything with the same name as one row. */
export interface KitchenRow {
  key: string;
  /** In the spelling of the first part. */
  name: string;
  /** Added up where the unit is the same. Empty when none has an amount. */
  amount: string;
  parts: KitchenPart[];
}

export interface KitchenSections {
  toBuy: KitchenRow[];
  /** Still to buy, but usually at home. */
  atHome: KitchenRow[];
  gotIt: KitchenRow[];
}

/** What counts: meals without a day, meals from today up to the chosen day, and all hand-added items. */
function partsOf(view: KitchenResponse, days: ShoppingDays): KitchenPart[] {
  const end = addDays(view.today, Number(days));
  const meals = view.meals.filter((meal) => meal.day === null || (meal.day >= view.today && meal.day < end));
  return [
    ...meals.flatMap((meal) =>
      meal.ingredients.map(
        (ingredient): KitchenPart => ({
          key: `${meal.id}/${ingredient.id}`,
          ref: { mealId: meal.id, ingredientId: ingredient.id },
          name: ingredient.name,
          amount: ingredient.amount ? scaleAmount(ingredient.amount, meal.scale) : null,
          meal: meal.name,
          item: null,
          gotBy: ingredient.gotBy,
        }),
      ),
    ),
    ...view.items.map(
      (item): KitchenPart => ({
        key: item.id,
        ref: { itemId: item.id },
        name: item.name,
        amount: item.amount,
        meal: null,
        item,
        gotBy: item.gotBy,
      }),
    ),
  ];
}

function rowsOf(parts: readonly KitchenPart[]): KitchenRow[] {
  const byKey = new Map<string, KitchenPart[]>();
  for (const part of parts) {
    const key = matchKey(part.name);
    const list = byKey.get(key);
    if (list) list.push(part);
    else byKey.set(key, [part]);
  }
  return [...byKey]
    .map(([key, list]) => ({ key, name: list[0]!.name, amount: addAmounts(list.map((part) => part.amount), t("kitchen.some")), parts: list }))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }) || a.key.localeCompare(b.key));
}

export function kitchenSections(view: KitchenResponse, days: ShoppingDays): KitchenSections {
  const parts = partsOf(view, days);
  const pantry = new Set(view.pantry);
  const open = rowsOf(parts.filter((part) => !part.gotBy));
  return {
    toBuy: open.filter((row) => !pantry.has(row.key)),
    atHome: open.filter((row) => pantry.has(row.key)),
    gotIt: rowsOf(parts.filter((part) => part.gotBy)),
  };
}

/**
 * The line under a row: "For Adobo and Pancit", who added it when that was
 * someone else, or who has it. What you did yourself needs no words.
 */
export function kitchenLine(parts: readonly KitchenPart[], meId: string): string {
  const meals = [...new Set(parts.flatMap((part) => (part.meal === null ? [] : [part.meal])))];
  const dish = meals.length > 0 ? joinList(meals) : null;
  const others = (people: readonly (PersonRef | null | undefined)[]) =>
    [...new Map(people.flatMap((person) => (person && person.id !== meId ? [[person.id, person.name] as const] : []))).values()];

  if (parts.every((part) => part.gotBy)) {
    const names = others(parts.map((part) => part.gotBy));
    if (names.length === 0) return dish ? t("shopping.for", { dish }) : "";
    const withMe = parts.some((part) => part.gotBy?.id === meId);
    if (names.length === 1 && !withMe) {
      return dish ? t("shopping.forHasIt", { dish, name: names[0]! }) : t("shopping.hasIt", { name: names[0]! });
    }
    const all = joinList(withMe ? [...names, t("shopping.you")] : names);
    return dish ? t("shopping.forHaveIt", { dish, names: all }) : t("shopping.haveIt", { names: all });
  }
  if (dish) return t("shopping.for", { dish });
  const names = others(parts.map((part) => part.item?.addedBy));
  return names.length > 0 ? t("shopping.addedBy", { name: joinList(names) }) : "";
}

/** The names to suggest in the quick entry: everything on the list once, by name. */
export function kitchenNames(view: KitchenResponse): string[] {
  const byKey = new Map<string, string>();
  for (const { name } of [...view.meals.flatMap((meal) => meal.ingredients), ...view.items]) {
    if (!byKey.has(matchKey(name))) byKey.set(matchKey(name), name);
  }
  return [...byKey.values()].sort((a, b) => a.localeCompare(b));
}

export function marksFor(parts: readonly KitchenPart[], got: boolean): KitchenMark[] {
  return parts.map((part) => ({ ...part.ref, got }));
}

/** The ticked recipes: meals without a day. */
export function cookingMeals(view: KitchenResponse): KitchenMeal[] {
  return view.meals.filter((meal) => meal.day === null);
}

// ---------- how the view will be once a write is saved, so a tap shows at once ----------

/** A meal shown before the server made it: it cannot be changed yet. */
const UNSAVED = "unsaved:";

export function isUnsaved(meal: KitchenMeal): boolean {
  return meal.id.startsWith(UNSAVED);
}

/** What a mark is about: the latest one for the same thing counts. */
export function markKey(mark: KitchenMark): string {
  return "itemId" in mark ? mark.itemId : `${mark.mealId}/${mark.ingredientId}`;
}

export function withMarks(view: KitchenResponse, marks: readonly KitchenMark[], now: number): KitchenResponse {
  const got = new Map(marks.map((mark) => [markKey(mark), mark.got]));
  function marked<T extends { gotBy: PersonRef | null; gotAt: number | null }>(key: string, one: T): T {
    const state = got.get(key);
    if (state === undefined || state === (one.gotBy !== null)) return one;
    return { ...one, gotBy: state ? view.me : null, gotAt: state ? now : null };
  }
  return {
    ...view,
    meals: view.meals.map((meal) => ({ ...meal, ingredients: meal.ingredients.map((one) => marked(`${meal.id}/${one.id}`, one)) })),
    items: view.items.map((item) => marked(item.id, item)),
  };
}

/** A recipe on or off the list. Its ingredients follow with the server's answer. */
export function withRecipe(view: KitchenResponse, recipe: { id: string; name: string }, on: boolean, now: number): KitchenResponse {
  const isIt = (meal: KitchenMeal) => meal.day === null && meal.recipeId === recipe.id;
  if (!on) return { ...view, meals: view.meals.filter((meal) => !isIt(meal)) };
  if (view.meals.some(isIt)) return view;
  const meal: KitchenMeal = {
    id: `${UNSAVED}${recipe.id}`,
    name: recipe.name,
    recipeId: recipe.id,
    scale: "1",
    day: null,
    title: null,
    ingredients: [],
    addedBy: view.me,
    createdAt: now,
    updatedAt: now,
  };
  return { ...view, meals: [...view.meals, meal] };
}

export function withoutMeal(view: KitchenResponse, mealId: string): KitchenResponse {
  return { ...view, meals: view.meals.filter((meal) => meal.id !== mealId) };
}

export function withScale(view: KitchenResponse, mealId: string, scale: Scale): KitchenResponse {
  return { ...view, meals: view.meals.map((meal) => (meal.id === mealId ? { ...meal, scale } : meal)) };
}

export function withAtHome(view: KitchenResponse, name: string, atHome: boolean): KitchenResponse {
  const key = matchKey(name);
  const others = view.pantry.filter((one) => one !== key);
  return { ...view, pantry: atHome ? [...others, key] : others };
}
