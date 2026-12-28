import { useId, useState, type ReactNode } from "react";
import { LIMITS } from "../../shared/rules";
import { t } from "../i18n";
import { Suggestions } from "../components/Field";
import { putBack, readPasted, type PastedRow } from "../lib/ingredients";
import { lengthError, pasteListHandler, PasteBox, ReadSummary, RowNotes, type ListHolder } from "./PasteList";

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

const asPasted = (row: IngredientRow): PastedRow => ({ ...row, leftOut: row.leftOut ?? "", duplicate: row.duplicate ?? false });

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

/** Puts the cursor in a row's ingredient field once it is there. */
export function focusRow(id: string, index: number) {
  requestAnimationFrame(() => document.getElementById(`${id}-${index}`)?.focus());
}

interface IngredientsPartProps {
  /** Start of the rows' element ids, for focusRow. */
  id: string;
  label: string;
  hint?: string;
  rows: readonly IngredientRow[];
  /** Always a function of the latest rows, because a form's values may change while a photo is made ready. */
  onChange: (change: (rows: IngredientRow[]) => IngredientRow[]) => void;
  /** Rows to mark as missing their ingredient. */
  missing: ReadonlySet<number>;
  onMissing: (missing: ReadonlySet<number>) => void;
  /** What the rows belong to, and how many it can hold. */
  holder: ListHolder;
  /** Shows "Already have it" on every row. */
  withHave: boolean;
  /** Ingredient names suggested while typing. */
  names: readonly string[];
  /** Told the text of a list that was read into rows. */
  onRead?: (text: string) => void;
  /** Shown last, e.g. a tick about the pasted list. */
  children?: ReactNode;
}

/** The ingredients in a form: rows to fill in, "Add another" and "Paste a list". */
export function IngredientsPart({
  id,
  label,
  hint,
  rows,
  onChange,
  missing,
  onMissing,
  holder,
  withHave,
  names,
  onRead,
  children,
}: IngredientsPartProps) {
  const namesId = useId();
  // A pasted list: the field is open, and what reading left aside.
  const [pasting, setPasting] = useState(false);
  const [summary, setSummary] = useState<{ headings: string[]; notFitting: number } | null>(null);
  const max = holder === "recipe" ? LIMITS.ingredientsPerRecipe : LIMITS.ingredientsPerDish;

  function setRow(index: number, row: IngredientRow) {
    onChange((now) => now.map((old, i) => (i === index ? row : old)));
    if (missing.has(index)) onMissing(new Set([...missing].filter((i) => i !== index)));
  }

  /** Adds an empty row and puts the cursor in it. */
  function addRow() {
    onChange((now) => [...now, EMPTY_ROW]);
    focusRow(id, rows.length);
  }

  function removeRow(index: number) {
    onChange((now) => now.filter((_, i) => i !== index));
    onMissing(new Set());
  }

  /**
   * Reads a pasted list into rows after the ones already filled in; empty rows
   * go. Returns an error when nothing could be read.
   */
  function readList(text: string): string | null {
    const kept = rows.filter(isFilled);
    // Only rows typed by hand or saved before count as already on the list; rows from a paste have `leftOut`.
    const typed = kept.filter((row) => row.leftOut === undefined).map((row) => row.name);
    const result = readPasted(text, typed, max - kept.length);
    if (result.rows.length === 0 && result.notFitting === 0) return t("paste.nothing");
    onChange((now) => [...now.filter(isFilled), ...result.rows]);
    onMissing(new Set());
    setSummary({ headings: result.headings, notFitting: result.notFitting });
    onRead?.(text);
    setPasting(false);
    return null;
  }

  return (
    <fieldset className="hd-part">
      <legend className="hd-field-label">{label}</legend>
      <Suggestions id={namesId} names={names} />
      {hint ? <p className="hd-field-hint">{hint}</p> : null}
      {rows.length > 0 ? (
        <ol className="hd-ingredient-rows">
          {rows.map((row, index) => (
            <IngredientFields
              key={index}
              id={`${id}-${index}`}
              namesId={namesId}
              index={index}
              row={row}
              withHave={withHave}
              error={missing.has(index) ? t("idea.ingredientRequired") : lengthError(row)}
              onChange={(next) => setRow(index, next)}
              onPasteList={(text) => void readList(text)}
              onRemove={() => removeRow(index)}
              notes={
                row.leftOut || row.duplicate ? (
                  <RowNotes
                    row={asPasted(row)}
                    rowName={t("idea.ingredientN", { n: index + 1 })}
                    onPutBack={() => setRow(index, putBack(asPasted(row)))}
                    onAddAnyway={() => setRow(index, { ...row, duplicate: false })}
                  />
                ) : undefined
              }
            />
          ))}
        </ol>
      ) : null}
      {summary ? <ReadSummary headings={summary.headings} notFitting={summary.notFitting} holder={holder} /> : null}
      {pasting ? (
        <PasteBox onRead={readList} onCancel={() => setPasting(false)} />
      ) : (
        <div className="hd-part-buttons">
          {rows.length < max ? (
            <button type="button" className="hd-btn hd-btn--text" onClick={addRow}>
              {rows.length > 0 ? t("idea.addAnother") : t("ingredients.formTitle")}
            </button>
          ) : null}
          <button type="button" className="hd-btn hd-btn--text" onClick={() => setPasting(true)}>
            {t("paste.button")}
          </button>
        </div>
      )}
      {children}
    </fieldset>
  );
}

interface IngredientFieldsProps {
  id: string;
  namesId: string;
  index: number;
  row: IngredientRow;
  /** What is wrong with the row, shown under it. */
  error: string | null;
  onChange: (row: IngredientRow) => void;
  /** Text of two or more lines pasted into the name is read as a list. */
  onPasteList?: (text: string) => void;
  /** Lines under the row, such as "Left out: minced". */
  notes?: ReactNode;
  /** Shows a "Remove" button. */
  onRemove?: () => void;
  /** Leaves out "Already have it" when false. */
  withHave?: boolean;
}

/** One ingredient: name and amount side by side, then "Already have it". Only the first row shows its labels. */
export function IngredientFields({ id, namesId, index, row, error, onChange, onPasteList, notes, onRemove, withHave = true }: IngredientFieldsProps) {
  const n = index + 1;
  const labelClass = index === 0 ? "hd-field-label" : "hd-visually-hidden";
  return (
    <li className="hd-ingredient-row">
      <div className="hd-field">
        <label className={labelClass} htmlFor={id}>
          {index === 0 ? t("shopping.ingredient") : t("idea.ingredientN", { n })}
        </label>
        <input
          id={id}
          className="hd-input"
          value={row.name}
          maxLength={LIMITS.name}
          autoComplete="off"
          list={namesId}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : undefined}
          onChange={(event) => onChange({ ...row, name: event.target.value })}
          onPaste={pasteListHandler(onPasteList)}
        />
      </div>
      <div className="hd-field">
        <label className={labelClass} htmlFor={`${id}-amount`}>
          {index === 0 ? t("shopping.amount") : t("idea.amountN", { n })}
        </label>
        <input
          id={`${id}-amount`}
          className="hd-input"
          value={row.amount}
          maxLength={LIMITS.amount}
          autoComplete="off"
          onChange={(event) => onChange({ ...row, amount: event.target.value })}
        />
      </div>
      {error ? (
        <p className="hd-field-error hd-ingredient-error" id={`${id}-error`} role="alert">
          {error}
        </p>
      ) : null}
      <div className="hd-ingredient-foot">
        {withHave ? (
          <label className="hd-check">
            <input type="checkbox" checked={row.have} onChange={(event) => onChange({ ...row, have: event.target.checked })} />
            <span>
              {t("idea.have")}
              {index > 0 ? <span className="hd-visually-hidden"> ({t("idea.ingredientN", { n })})</span> : null}
            </span>
          </label>
        ) : null}
        {onRemove ? (
          <button type="button" className="hd-btn hd-btn--text" onClick={onRemove}>
            {t("paste.remove")}
            <span className="hd-visually-hidden"> ({t("idea.ingredientN", { n })})</span>
          </button>
        ) : null}
      </div>
      {notes ? <div className="hd-ingredient-notes">{notes}</div> : null}
    </li>
  );
}
