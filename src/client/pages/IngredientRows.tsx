import { useEffect, useId, type ReactNode } from "react";
import { LIMITS } from "../../shared/rules";
import { t } from "../i18n";
import { Suggestions } from "../components/Field";
import { EMPTY_ROW, hasUnread, lengthError, maxRows, readList, type IngredientRow, type ListHolder, type PastedList } from "../lib/ingredientRows";
import { putBack, type PastedRow } from "../lib/ingredients";
import { pasteListHandler, PasteBox, ReadSummary, RowNotes } from "./PasteList";

const asPasted = (row: IngredientRow): PastedRow => ({ ...row, leftOut: row.leftOut ?? "", duplicate: row.duplicate ?? false });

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
  /** The "Paste a list" field and what reading left aside; kept by the form, so saving can read it too. */
  list: PastedList;
  onList: (list: PastedList) => void;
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
  list,
  onList,
  holder,
  withHave,
  names,
  onRead,
  children,
}: IngredientsPartProps) {
  const namesId = useId();
  const { box, summary, notice } = list;
  const noticeId = useId();

  // The button to save is further down, so the form may show another part of itself.
  useEffect(() => {
    if (notice) document.getElementById(noticeId)?.scrollIntoView({ block: "center" });
  }, [notice, noticeId]);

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

  /** Reads the text of the open field. */
  function readBox(text: string) {
    const read = readList(rows, text, holder);
    onList(read.found ? read.list : { ...read.list, summary });
    if (read.found) take(read.rows, text);
  }

  /** Reads a list pasted into an ingredient field. Text that waits in the open field stays there. */
  function readPaste(text: string) {
    const read = readList(rows, text, holder);
    if (!read.found) return;
    onList({ ...read.list, box: hasUnread(box) ? box : null });
    take(read.rows, text);
  }

  function take(next: IngredientRow[], text: string) {
    onChange(() => next);
    onMissing(new Set());
    onRead?.(text);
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
              onPasteList={readPaste}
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
      {notice ? (
        <p className="hd-form-error" id={noticeId} role="alert">
          {notice}
        </p>
      ) : null}
      {box ? (
        <PasteBox box={box} onChange={(next) => onList({ ...list, box: next, notice: null })} onRead={readBox} onCancel={() => onList({ ...list, box: null })} />
      ) : (
        <div className="hd-part-buttons">
          {rows.length < maxRows(holder) ? (
            <button type="button" className="hd-btn hd-btn--text" onClick={addRow}>
              {rows.length > 0 ? t("idea.addAnother") : t("ingredients.formTitle")}
            </button>
          ) : null}
          <button type="button" className="hd-btn hd-btn--text" onClick={() => onList({ ...list, box: { text: "" } })}>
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
