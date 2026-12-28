import { useState, type FormEvent } from "react";
import type { Party } from "../../shared/api";
import { DEFAULT_LOCK_BEFORE_MS, LIMITS, THEMES, type Theme } from "../../shared/rules";
import { t } from "../i18n";
import { brusselsParts } from "../../shared/dates";
import { formatWhen, fromBrussels } from "../lib/dates";
import { useNow } from "../lib/useApiData";
import { SelectField, TextField } from "../components/Field";

const HOUR_MS = 60 * 60 * 1000;

export interface PartyValues {
  name: string;
  startsAt: number;
  lockAt: number;
  theme: Theme;
}

interface PartyFormProps {
  party?: Party;
  submitLabel: string;
  /** Returns an error to show, or null when saved. */
  onSubmit: (values: PartyValues) => Promise<string | null>;
}

const THEME_OPTIONS = THEMES.map((theme) => ({ value: theme, label: t(`theme.${theme}`) }));

/** Name, date and time in Brussels, lock hours with the resulting time, theme. */
export function PartyForm({ party, submitLabel, onSubmit }: PartyFormProps) {
  const now = useNow();
  const start = party ? brusselsParts(party.startsAt) : { date: "", time: "18:00" };
  const [name, setName] = useState(party?.name ?? "");
  const [date, setDate] = useState(start.date);
  const [time, setTime] = useState(start.time);
  const [lockHours, setLockHours] = useState(String((party ? party.startsAt - party.lockAt : DEFAULT_LOCK_BEFORE_MS) / HOUR_MS));
  const [theme, setTheme] = useState<Theme>(party?.theme ?? "everyday");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const startsAt = fromBrussels(date, time);
  const hours = lockHours.trim() === "" ? NaN : Number(lockHours);
  const hoursValid = Number.isFinite(hours) && hours >= 0;
  const lockAt = startsAt !== null && hoursValid ? startsAt - Math.round(hours * HOUR_MS) : null;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!name.trim() || startsAt === null) return setError(t("partyForm.invalid"));
    if (lockAt === null) return setError(t("partyForm.lockInvalid"));
    setBusy(true);
    setError(await onSubmit({ name: name.trim(), startsAt, lockAt, theme }));
    setBusy(false);
  }

  return (
    <form className="hd-form hd-panel" onSubmit={submit} noValidate>
      <TextField label={t("partyForm.name")} value={name} maxLength={LIMITS.name} required onChange={(e) => setName(e.target.value)} />
      <div className="hd-form-row">
        <TextField label={t("partyForm.date")} type="date" value={date} required onChange={(e) => setDate(e.target.value)} />
        <TextField label={t("partyForm.time")} type="time" value={time} required onChange={(e) => setTime(e.target.value)} />
      </div>
      <TextField
        label={t("partyForm.lockHours")}
        type="number"
        inputMode="numeric"
        min={0}
        step={1}
        value={lockHours}
        hint={lockAt !== null ? t("partyForm.locksAt", { date: formatWhen(lockAt, now) }) : undefined}
        error={lockAt !== null && lockAt <= now ? t("partyForm.lockPast") : undefined}
        onChange={(e) => setLockHours(e.target.value)}
      />
      <SelectField label={t("partyForm.theme")} value={theme} options={THEME_OPTIONS} onChange={(e) => setTheme(e.target.value as Theme)} />
      {error ? (
        <p className="hd-form-error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="hd-actions">
        <button type="submit" className="hd-btn hd-btn--primary" disabled={busy}>
          {submitLabel}
        </button>
      </div>
    </form>
  );
}
