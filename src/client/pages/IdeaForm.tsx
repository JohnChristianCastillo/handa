import { useEffect, useId, useState, type FormEvent } from "react";
import { COURSES, LIMITS, type Course } from "../../shared/rules";
import { t } from "../i18n";
import { CheckboxField, SelectField, Suggestions, TextAreaField, TextField } from "../components/Field";
import { PhotoButton } from "../components/Photo";
import { preparePhoto, type PreparedPhoto } from "../lib/photo";

export interface IngredientRow {
  name: string;
  amount: string;
  have: boolean;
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
}

const EMPTY_ROW: IngredientRow = { name: "", amount: "", have: false };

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
  // Rows with an amount but no ingredient.
  const [rowErrors, setRowErrors] = useState<ReadonlySet<number>>(new Set());
  const rowsId = useId();

  function setRow(index: number, row: IngredientRow) {
    setValues({ ...values, ingredients: values.ingredients.map((old, i) => (i === index ? row : old)) });
    if (rowErrors.has(index)) setRowErrors(new Set([...rowErrors].filter((i) => i !== index)));
  }

  /** Adds an empty row and puts the cursor in it. */
  function addRow() {
    const index = values.ingredients.length;
    setValues({ ...values, ingredients: [...values.ingredients, EMPTY_ROW] });
    requestAnimationFrame(() => document.getElementById(`${rowsId}-${index}`)?.focus());
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    const rows = values.ingredients.map((row) => ({ ...row, name: row.name.trim(), amount: row.amount.trim() }));
    const missing = new Set(rows.flatMap((row, index) => (!row.name && row.amount ? [index] : [])));
    if (!values.name.trim()) setNameError(t("idea.nameRequired"));
    setRowErrors(missing);
    if (!values.name.trim() || missing.size > 0) return;
    setBusy(true);
    const error = await onSubmit({
      ...values,
      name: values.name.trim(),
      note: values.note.trim(),
      ingredients: rows.filter((row) => row.name),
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
          setValues({ ...values, name: event.target.value });
          setNameError(undefined);
        }}
      />
      <SelectField
        label={t("idea.course")}
        value={values.course}
        options={COURSE_OPTIONS}
        onChange={(event) => setValues({ ...values, course: event.target.value as Course })}
      />
      <TextAreaField
        label={t("idea.note")}
        hint={t("idea.noteHint")}
        value={values.note}
        maxLength={LIMITS.note}
        rows={2}
        onChange={(event) => setValues({ ...values, note: event.target.value })}
      />
      <PhotoField photo={values.photo} current={currentPhoto} disabled={busy} onChange={(photo) => setValues({ ...values, photo })} />
      {withClaim ? (
        <CheckboxField
          label={t("idea.claim")}
          hint={values.claim && locked ? t("idea.claimLocked") : t("idea.claimHint")}
          checked={values.claim}
          onChange={(event) => setValues({ ...values, claim: event.target.checked })}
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
                error={rowErrors.has(index)}
                onChange={(next) => setRow(index, next)}
              />
            ))}
          </ol>
          {values.ingredients.length < LIMITS.ingredientsPerDish ? (
            <button type="button" className="hd-btn hd-btn--text" onClick={addRow}>
              {t("idea.addAnother")}
            </button>
          ) : null}
        </fieldset>
      ) : null}
      {formError ? (
        <p className="hd-form-error" role="alert">
          {formError}
        </p>
      ) : null}
      <div className="hd-actions">
        <button type="submit" className="hd-btn hd-btn--primary" disabled={busy}>
          {busy && values.photo ? t("photo.uploading") : submitLabel}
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
  error: boolean;
  onChange: (row: IngredientRow) => void;
}

/** One ingredient: name and amount side by side, then "Already have it". Only the first row shows its labels. */
function IngredientFields({ id, namesId, index, row, error, onChange }: IngredientFieldsProps) {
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
          {t("idea.ingredientRequired")}
        </p>
      ) : null}
      <label className="hd-check hd-ingredient-have">
        <input type="checkbox" checked={row.have} onChange={(event) => onChange({ ...row, have: event.target.checked })} />
        <span>
          {t("idea.have")}
          {index > 0 ? <span className="hd-visually-hidden"> ({t("idea.ingredientN", { n })})</span> : null}
        </span>
      </label>
    </li>
  );
}

interface PhotoFieldProps {
  photo: PreparedPhoto | null;
  current: string | null;
  disabled: boolean;
  onChange: (photo: PreparedPhoto | null) => void;
}

/** "Photo (optional)": a small plate preview of the chosen photo (or today's), and a button to choose one. */
export function PhotoField({ photo, current, disabled, onChange }: PhotoFieldProps) {
  const labelId = useId();
  const [error, setError] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  // The thumbnail of the chosen photo, exactly as it will be uploaded.
  const [preview, setPreview] = useState<string | null>(null);
  useEffect(() => (preview ? () => URL.revokeObjectURL(preview) : undefined), [preview]);

  async function choose(file: File) {
    setError(null);
    setReading(true);
    const prepared = await preparePhoto(file);
    setReading(false);
    if (!prepared) return setError(t("photo.unreadable"));
    setPreview(URL.createObjectURL(prepared.thumb));
    onChange(prepared);
  }

  function dontUse() {
    setPreview(null);
    onChange(null);
  }

  const shown = (photo && preview) ?? current;
  return (
    <div className="hd-field" role="group" aria-labelledby={labelId}>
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
