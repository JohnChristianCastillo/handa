// The ingredient rows of a form, and reading a pasted list into them. No React
// or DOM types, so the tests can use it.

import { LIMITS } from "../../shared/rules";
import { t } from "../i18n";
import { readPasted } from "./ingredients";

/** What a list of ingredients belongs to. */
export type ListHolder = "dish" | "recipe";

export interface IngredientRow {
  /** The ingredient this row already is, when editing a recipe. */
  id?: string;
  name: string;
  amount: string;
  have: boolean;
  /** From a pasted list: words cut from the name. */
  leftOut?: string;
  /** From a pasted list: already on the list, so not added unless the person says so. */
  duplicate?: boolean;
}

export const EMPTY_ROW: IngredientRow = { name: "", amount: "", have: false };

/** The open "Paste a list" field: its text, and why it could not be read. */
export interface PasteText {
  text: string;
  error?: string;
}

/** Pasting in a form: the open field, if any, and what the last reading left aside. */
export interface PastedList {
  box: PasteText | null;
  summary: { headings: string[]; notFitting: number } | null;
  /** Why saving stopped, shown with the rows. */
  notice: string | null;
}

export const NO_LIST: PastedList = { box: null, summary: null, notice: null };

export const maxRows = (holder: ListHolder) => (holder === "recipe" ? LIMITS.ingredientsPerRecipe : LIMITS.ingredientsPerDish);

const isFilled = (row: IngredientRow) => row.name.trim() !== "" || row.amount.trim() !== "";

/** The rows as they are saved: trimmed, without empty ones and without the duplicates nobody asked for. */
export function rowsToSave(rows: readonly IngredientRow[]): IngredientRow[] {
  return rows
    .filter((row) => row.name.trim() && !row.duplicate)
    .map(({ id, name, amount, have }) => ({ ...(id ? { id } : {}), name: name.trim(), amount: amount.trim(), have }));
}

/** The places of rows with an amount but no ingredient. */
export function rowsWithoutName(rows: readonly IngredientRow[]): Set<number> {
  return new Set(rows.flatMap((row, index) => (!row.name.trim() && row.amount.trim() ? [index] : [])));
}

/**
 * The error of a row whose name or amount is too long to save; nothing is cut.
 * A saved ingredient (with an id) may hold a longer amount that was scaled.
 */
export function lengthError(row: { id?: string; name: string; amount: string }): string | null {
  const max = row.id ? LIMITS.scaledAmount : LIMITS.amount;
  if (row.name.trim().length > LIMITS.name) return t("paste.nameLong", { max: LIMITS.name });
  if (row.amount.trim().length > max) return t("paste.amountLong", { max });
  return null;
}

/** Text in the open field that was not read yet. */
export function hasUnread(box: PasteText | null): box is PasteText {
  return box !== null && box.text.trim() !== "";
}

export interface ReadList {
  /** Whether there were ingredients in the text. */
  found: boolean;
  /** All rows of the form afterwards. */
  rows: IngredientRow[];
  list: PastedList;
  /** Saving these rows right away would lose something, so the person looks first. */
  mustCheck: boolean;
}

/**
 * Reads a pasted list into rows after the ones already filled in; empty rows
 * go. Without any ingredient in it the rows stay, and the field says so.
 */
export function readList(rows: readonly IngredientRow[], text: string, holder: ListHolder): ReadList {
  const kept = rows.filter(isFilled);
  // Only rows typed by hand or saved before count as already on the list; rows from a paste have `leftOut`.
  const typed = kept.filter((row) => row.leftOut === undefined).map((row) => row.name);
  const { rows: read, headings, notFitting } = readPasted(text, typed, maxRows(holder) - kept.length);
  if (read.length === 0 && notFitting === 0) {
    return { found: false, rows: [...rows], list: { box: { text, error: t("paste.nothing") }, summary: null, notice: null }, mustCheck: true };
  }
  return {
    found: true,
    rows: [...kept, ...read],
    list: { box: null, summary: { headings, notFitting }, notice: null },
    // A dish keeps the full lines in its recipe text; a recipe has no other place for the words left out.
    mustCheck: notFitting > 0 || read.some((row) => row.duplicate || lengthError(row) !== null || (holder === "recipe" && row.leftOut !== "")),
  };
}

/**
 * For saving a form: reads the text that is still in the open field, or null
 * when there is none. Text the person already saw refused does not stop them twice.
 */
export function readUnread(rows: readonly IngredientRow[], { box }: PastedList, holder: ListHolder): ReadList | null {
  if (!hasUnread(box) || box.error) return null;
  const read = readList(rows, box.text, holder);
  return read.mustCheck ? { ...read, list: { ...read.list, notice: t("paste.check") } } : read;
}
