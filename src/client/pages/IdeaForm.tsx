import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { COURSES, LIMITS, type Course } from "../../shared/rules";
import { t } from "../i18n";
import { CheckboxField, SelectField, Suggestions, TextAreaField, TextField } from "../components/Field";
import { PhotoButton } from "../components/Photo";
import { putBack, readPasted, recipeLines, type PastedRow } from "../lib/ingredients";
import { pastedImage } from "../lib/paste";
import { canReadClipboard, isTextField, preparePhoto, readClipboardImage, type PreparedPhoto } from "../lib/photo";
import { lengthError, pasteListHandler, PasteBox, ReadSummary, RowNotes } from "./PasteList";

export interface IngredientRow {
  name: string;
  amount: string;
  have: boolean;
  /** From a pasted list: words cut from the name. */
  leftOut?: string;
  /** From a pasted list: already on the list, so not added unless the person says so. */
  duplicate?: boolean;
}

export interface IdeaValues {
  name: string;
  course: Course;
  note: string;
  claim: boolean;
  /** Only when adding; rows left empty are dropped before sending. */
  ingredients: IngredientRow[];
  /** A new photo, made ready in the browser; saved after the dish. */
  photo: PreparedPhoto | null;
  /** The pasted list's full lines for the recipe text; saved after the dish. */
  recipe?: string | null;
}

const EMPTY_ROW: IngredientRow = { name: "", amount: "", have: false };

const asPasted = (row: IngredientRow): PastedRow => ({ ...row, leftOut: row.leftOut ?? "", duplicate: row.duplicate ?? false });

interface IdeaFormProps {
  initial: IdeaValues;
  /** Show the "I'll make this myself" tick and the ingredients (adding only). */
  withClaim: boolean;
  /** After the lock: taking it now cannot be undone in the app. */
  locked: boolean;
  submitLabel: string;
  /** Returns an error to show in the form, or null when done. */
  onSubmit: (values: IdeaValues) => Promise<string | null>;
  onCancel: () => void;
  /** Ingredient names already used in the party, suggested while typing. */
  names?: readonly string[];
  /** The dish's photo today (thumbnail address), when editing one that has it. */
  currentPhoto?: string | null;
}

export const COURSE_OPTIONS = COURSES.map((course) => ({ value: course, label: t(`courseOne.${course}`) }));

/** The add and edit form for an idea, inside a dialog. */
export function IdeaForm({ initial, withClaim, locked, submitLabel, onSubmit, onCancel, names = [], currentPhoto = null }: IdeaFormProps) {
  const namesId = useId();
  const [values, setValues] = useState(initial);
  const [nameError, setNameError] = useState<string>();
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // True while a chosen or pasted photo is being made ready: saving waits for it.
  const [preparing, setPreparing] = useState(false);
  // Rows with an amount but no ingredient.
  const [rowErrors, setRowErrors] = useState<ReadonlySet<number>>(new Set());
  const rowsId = useId();
  // A pasted list: the field is open, what reading left aside, and the full lines for the recipe.
  const [pasting, setPasting] = useState(false);
  const [summary, setSummary] = useState<{ headings: string[]; notFitting: number } | null>(null);
  const [recipeText, setRecipeText] = useState("");
  const [toRecipe, setToRecipe] = useState(true);

  function setRow(index: number, row: IngredientRow) {
    setValues((now) => ({ ...now, ingredients: now.ingredients.map((old, i) => (i === index ? row : old)) }));
    setRowErrors((now) => (now.has(index) ? new Set([...now].filter((i) => i !== index)) : now));
  }

  /** Adds an empty row and puts the cursor in it. */
  function addRow() {
    const index = values.ingredients.length;
    setValues((now) => ({ ...now, ingredients: [...now.ingredients, EMPTY_ROW] }));
    requestAnimationFrame(() => document.getElementById(`${rowsId}-${index}`)?.focus());
  }

  /** Removes a row; the part closes when the last one goes. */
  function removeRow(index: number) {
    setValues((now) => ({ ...now, ingredients: now.ingredients.filter((_, i) => i !== index) }));
    setRowErrors(new Set());
  }

  /**
   * Reads a pasted list into rows after the ones already filled in; empty rows
   * go. Returns an error when nothing could be read.
   */
  function readList(text: string): string | null {
    const filled = (rows: IngredientRow[]) => rows.filter((row) => row.name.trim() || row.amount.trim());
    const kept = filled(values.ingredients);
    // Only rows typed by hand count as already on the list; rows from a paste have `leftOut`.
    const typed = kept.filter((row) => row.leftOut === undefined).map((row) => row.name);
    const result = readPasted(text, typed, LIMITS.ingredientsPerDish - kept.length);
    if (result.rows.length === 0 && result.notFitting === 0) return t("paste.nothing");
    setValues((now) => ({ ...now, ingredients: [...filled(now.ingredients), ...result.rows] }));
    setRowErrors(new Set());
    setSummary({ headings: result.headings, notFitting: result.notFitting });
    const lines = recipeLines(text);
    setRecipeText((now) => (now ? `${now}\n${lines}` : lines));
    setPasting(false);
    return null;
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (preparing) return;
    const rows = values.ingredients.map((row) => ({ ...row, name: row.name.trim(), amount: row.amount.trim() }));
    const missing = new Set(rows.flatMap((row, index) => (!row.name && row.amount ? [index] : [])));
    if (!values.name.trim()) setNameError(t("idea.nameRequired"));
    setRowErrors(missing);
    if (!values.name.trim() || missing.size > 0 || rows.some((row) => lengthError(row))) return;
    setBusy(true);
    const error = await onSubmit({
      ...values,
      name: values.name.trim(),
      note: values.note.trim(),
      ingredients: rows.filter((row) => row.name && !row.duplicate).map(({ name, amount, have }) => ({ name, amount, have })),
      // The tick sits in the ingredients part: closed, it does not apply.
      recipe: toRecipe && recipeText && values.ingredients.length > 0 ? recipeText : null,
    });
    setBusy(false);
    setFormError(error);
  }

  return (
    <form className="hd-form" onSubmit={submit} noValidate>
      <TextField
        label={t("idea.name")}
        value={values.name}
        maxLength={LIMITS.name}
        autoComplete="off"
        data-autofocus
        required
        error={nameError}
        onChange={(event) => {
          const name = event.target.value;
          setValues((now) => ({ ...now, name }));
          setNameError(undefined);
        }}
      />
      <SelectField
        label={t("idea.course")}
        value={values.course}
        options={COURSE_OPTIONS}
        onChange={(event) => {
          const course = event.target.value as Course;
          setValues((now) => ({ ...now, course }));
        }}
      />
      <TextAreaField
        label={t("idea.note")}
        hint={t("idea.noteHint")}
        value={values.note}
        maxLength={LIMITS.note}
        rows={2}
        onChange={(event) => {
          const note = event.target.value;
          setValues((now) => ({ ...now, note }));
        }}
      />
      <PhotoField
        photo={values.photo}
        current={currentPhoto}
        disabled={busy}
        onPreparing={setPreparing}
        onChange={(photo) => setValues((now) => ({ ...now, photo }))}
      />
      {withClaim ? (
        <CheckboxField
          label={t("idea.claim")}
          hint={values.claim && locked ? t("idea.claimLocked") : t("idea.claimHint")}
          checked={values.claim}
          onChange={(event) => {
            const claim = event.target.checked;
            setValues((now) => ({ ...now, claim }));
          }}
        />
      ) : null}
      {withClaim && values.ingredients.length === 0 ? (
        <button type="button" className="hd-btn hd-btn--text hd-open-part" onClick={addRow}>
          {t("idea.ingredients")}
        </button>
      ) : null}
      {withClaim && values.ingredients.length > 0 ? (
        <fieldset className="hd-part">
          <legend className="hd-field-label">{t("idea.ingredients")}</legend>
          <Suggestions id={namesId} names={names} />
          <p className="hd-field-hint">{t("idea.ingredientsHint")}</p>
          <ol className="hd-ingredient-rows">
            {values.ingredients.map((row, index) => (
              <IngredientFields
                key={index}
                id={`${rowsId}-${index}`}
                namesId={namesId}
                index={index}
                row={row}
                error={rowErrors.has(index) ? t("idea.ingredientRequired") : lengthError(row)}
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
          {summary ? <ReadSummary headings={summary.headings} notFitting={summary.notFitting} /> : null}
          {pasting ? (
            <PasteBox onRead={readList} onCancel={() => setPasting(false)} />
          ) : (
            <div className="hd-part-buttons">
              {values.ingredients.length < LIMITS.ingredientsPerDish ? (
                <button type="button" className="hd-btn hd-btn--text" onClick={addRow}>
                  {t("idea.addAnother")}
                </button>
              ) : null}
              <button type="button" className="hd-btn hd-btn--text" onClick={() => setPasting(true)}>
                {t("paste.button")}
              </button>
            </div>
          )}
          {recipeText ? (
            <CheckboxField
              label={t("paste.toRecipe")}
              hint={t("paste.toRecipeHint")}
              checked={toRecipe}
              onChange={(event) => setToRecipe(event.target.checked)}
            />
          ) : null}
        </fieldset>
      ) : null}
      {formError ? (
        <p className="hd-form-error" role="alert">
          {formError}
        </p>
      ) : null}
      <div className="hd-actions">
        <button type="submit" className="hd-btn hd-btn--primary" disabled={busy || preparing} aria-busy={busy || preparing || undefined}>
          {preparing ? t("photo.preparing") : busy && values.photo ? t("photo.uploading") : submitLabel}
        </button>
        <button type="button" className="hd-btn hd-btn--quiet" onClick={onCancel}>
          {t("common.cancel")}
        </button>
      </div>
    </form>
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
}

/** One ingredient: name and amount side by side, then "Already have it". Only the first row shows its labels. */
export function IngredientFields({ id, namesId, index, row, error, onChange, onPasteList, notes, onRemove }: IngredientFieldsProps) {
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
        <label className="hd-check">
          <input type="checkbox" checked={row.have} onChange={(event) => onChange({ ...row, have: event.target.checked })} />
          <span>
            {t("idea.have")}
            {index > 0 ? <span className="hd-visually-hidden"> ({t("idea.ingredientN", { n })})</span> : null}
          </span>
        </label>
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

interface PhotoFieldProps {
  photo: PreparedPhoto | null;
  current: string | null;
  disabled: boolean;
  /** Told when a photo starts and stops being made ready, so the form can wait for it. */
  onPreparing?: (preparing: boolean) => void;
  onChange: (photo: PreparedPhoto | null) => void;
}

/**
 * "Photo (optional)": a small plate preview of the chosen photo (or today's),
 * a button to choose one and, where the browser allows it, one to paste one.
 * Ctrl+V / Cmd+V with a picture anywhere in the same dialog also sets it.
 */
export function PhotoField({ photo, current, disabled, onPreparing, onChange }: PhotoFieldProps) {
  const labelId = useId();
  const root = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  // The thumbnail of the chosen photo, exactly as it will be uploaded.
  const [preview, setPreview] = useState<string | null>(null);
  useEffect(() => (preview ? () => URL.revokeObjectURL(preview) : undefined), [preview]);

  async function choose(file: File) {
    setError(null);
    setReading(true);
    onPreparing?.(true);
    const prepared = await preparePhoto(file);
    setReading(false);
    onPreparing?.(false);
    if (!prepared) return setError(t("photo.unreadable"));
    setPreview(URL.createObjectURL(prepared.thumb));
    onChange(prepared);
  }

  async function paste() {
    const result = await readClipboardImage();
    if (result instanceof File) await choose(result);
    else setError(t(result === "empty" ? "photo.pasteEmpty" : "photo.pasteDenied"));
  }

  // A picture pasted anywhere in this dialog becomes the photo; other pastes go on as usual.
  const onPaste = useRef<(file: File) => void>(() => undefined);
  useEffect(() => {
    onPaste.current = (file) => {
      if (!disabled && !reading) void choose(file);
    };
  });
  useEffect(() => {
    const listener = (event: ClipboardEvent) => {
      const dialog = root.current?.closest("dialog");
      const target = event.target;
      // Only pastes in this field's own dialog, not in one opened over it.
      if (dialog && target instanceof Node && target !== document.body && !dialog.contains(target)) return;
      const file = pastedImage(event.clipboardData, isTextField(target));
      if (!file) return;
      event.preventDefault();
      onPaste.current(file);
    };
    document.addEventListener("paste", listener);
    return () => document.removeEventListener("paste", listener);
  }, []);

  function dontUse() {
    setPreview(null);
    onChange(null);
  }

  const shown = (photo && preview) ?? current;
  return (
    <div ref={root} className="hd-field" role="group" aria-labelledby={labelId}>
      <span className="hd-field-label" id={labelId}>
        {t("photo.field")}
      </span>
      <div className="hd-photo-field">
        {shown ? <img className="hd-plate hd-plate--preview" src={shown} alt={t("photo.chosen")} /> : null}
        <PhotoButton
          className="hd-btn hd-btn--quiet"
          label={shown ? t("photo.change") : t("photo.choose")}
          disabled={disabled || reading}
          onFile={(file) => void choose(file)}
        />
        {canReadClipboard() ? (
          <button type="button" className="hd-btn hd-btn--quiet" disabled={disabled || reading} onClick={() => void paste()}>
            {t("photo.paste")}
          </button>
        ) : null}
        {photo ? (
          <button type="button" className="hd-btn hd-btn--text" disabled={disabled} onClick={dontUse}>
            {t("photo.dontUse")}
          </button>
        ) : null}
      </div>
      {error ? (
        <p className="hd-field-error" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
