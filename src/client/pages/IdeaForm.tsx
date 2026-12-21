import { useState, type FormEvent } from "react";
import { COURSES, LIMITS, type Course } from "../../shared/rules";
import { t } from "../i18n";
import { CheckboxField, SelectField, TextAreaField, TextField } from "../components/Field";

export interface IdeaValues {
  name: string;
  course: Course;
  note: string;
  claim: boolean;
}

interface IdeaFormProps {
  initial: IdeaValues;
  /** Show the "I'll make this myself" tick (adding only). */
  withClaim: boolean;
  /** After the lock: taking it now cannot be undone in the app. */
  locked: boolean;
  submitLabel: string;
  /** Returns an error to show in the form, or null when done. */
  onSubmit: (values: IdeaValues) => Promise<string | null>;
  onCancel: () => void;
}

export const COURSE_OPTIONS = COURSES.map((course) => ({ value: course, label: t(`courseOne.${course}`) }));

/** The add and edit form for an idea, inside a dialog. */
export function IdeaForm({ initial, withClaim, locked, submitLabel, onSubmit, onCancel }: IdeaFormProps) {
  const [values, setValues] = useState(initial);
  const [nameError, setNameError] = useState<string>();
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!values.name.trim()) {
      setNameError(t("idea.nameRequired"));
      return;
    }
    setBusy(true);
    const error = await onSubmit({ ...values, name: values.name.trim(), note: values.note.trim() });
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
      {withClaim ? (
        <CheckboxField
          label={t("idea.claim")}
          hint={values.claim && locked ? t("idea.claimLocked") : t("idea.claimHint")}
          checked={values.claim}
          onChange={(event) => setValues({ ...values, claim: event.target.checked })}
        />
      ) : null}
      {formError ? (
        <p className="hd-form-error" role="alert">
          {formError}
        </p>
      ) : null}
      <div className="hd-actions">
        <button type="submit" className="hd-btn hd-btn--primary" disabled={busy}>
          {submitLabel}
        </button>
        <button type="button" className="hd-btn hd-btn--quiet" onClick={onCancel}>
          {t("common.cancel")}
        </button>
      </div>
    </form>
  );
}
