import { useState, type FormEvent } from "react";
import type { Scale } from "../../shared/amounts";
import type { AddMealRequest, OwnRecipesResponse } from "../../shared/api";
import { LIMITS } from "../../shared/rules";
import { t } from "../i18n";
import { canMoveTo, daysToChoose } from "../lib/calendar";
import { errorMessage } from "../lib/errors";
import { filterRecipes, SCALE_OPTIONS } from "../lib/recipes";
import { useApiData } from "../lib/useApiData";
import { TextField } from "../components/Field";
import { LoadingText } from "../components/LoadingText";
import { Segments } from "../components/Segments";
import { RecipeChoices } from "./AddFromRecipe";
import { TitleField } from "./TitleField";

const QUICK = [t("calendar.leftovers"), t("calendar.eatingOut"), t("calendar.takeaway")];

interface AddMealProps {
  day: string;
  /** Titles used before in this kitchen. */
  titles: readonly string[];
  /** Saves it; the dialog closes when that worked. */
  onAdd: (meal: AddMealRequest, name: string) => Promise<void>;
}

/** "Add" on a day: find a recipe or type a name, then its title and how much to make. */
export function AddMeal({ day, titles, onAdd }: AddMealProps) {
  const { state } = useApiData<OwnRecipesResponse>("/api/recipes");
  const [text, setText] = useState("");
  const [picked, setPicked] = useState<{ name: string; recipeId: string | null } | null>(null);
  const [scale, setScale] = useState<Scale>("1");
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const typed = text.trim();

  if (picked) {
    const { name, recipeId } = picked;
    const submit = async (event: FormEvent) => {
      event.preventDefault();
      setBusy(true);
      await onAdd({ ...(recipeId ? { recipeId, scale } : { name }), day, title }, name);
      setBusy(false);
    };
    return (
      <form className="hd-form" onSubmit={(event) => void submit(event)} noValidate>
        <h3 className="hd-dish-name">{name}</h3>
        {recipeId ? (
          <div className="hd-field">
            <span className="hd-field-label" aria-hidden="true">
              {t("recipes.scale")}
            </span>
            <Segments label={t("recipes.scale")} options={SCALE_OPTIONS} value={scale} disabled={busy} onChange={setScale} />
          </div>
        ) : null}
        <TitleField used={titles} initial={title} disabled={busy} onChange={setTitle} />
        <div className="hd-actions">
          <button type="submit" className="hd-btn hd-btn--primary" disabled={busy} aria-busy={busy || undefined}>
            {t("calendar.add")}
          </button>
          <button type="button" className="hd-btn hd-btn--quiet" onClick={() => setPicked(null)}>
            {t("calendar.back")}
          </button>
        </div>
      </form>
    );
  }

  const found = state.status === "ready" ? filterRecipes(state.data.recipes, { text, course: "", mineOnly: false }, state.data.me.id) : [];
  return (
    <form
      className="hd-form"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (typed) setPicked({ name: typed, recipeId: null });
      }}
    >
      <TextField
        label={t("calendar.search")}
        type="search"
        value={text}
        maxLength={LIMITS.name}
        autoComplete="off"
        onChange={(event) => setText(event.target.value)}
      />
      <div className="hd-actions hd-quick-meals">
        {typed ? (
          <button type="submit" className="hd-btn hd-btn--quiet">
            {t("calendar.addTyped", { name: typed })}
          </button>
        ) : (
          QUICK.map((name) => (
            <button key={name} type="button" className="hd-btn hd-btn--quiet" onClick={() => setPicked({ name, recipeId: null })}>
              {name}
            </button>
          ))
        )}
      </div>
      {state.status === "loading" ? <LoadingText role="status" /> : null}
      {state.status === "error" ? <p role="alert">{errorMessage(state.error)}</p> : null}
      {state.status === "ready" ? (
        <RecipeChoices recipes={found} meId={state.data.me.id} onPick={({ id, name }) => setPicked({ name, recipeId: id })} />
      ) : null}
    </form>
  );
}

interface ChangeTitleProps {
  current: string | null;
  titles: readonly string[];
  /** An empty title removes it. */
  onSave: (title: string) => Promise<void>;
}

/** "Title" on a meal: sets, changes or removes it. */
export function ChangeTitle({ current, titles, onSave }: ChangeTitleProps) {
  const [title, setTitle] = useState(current ?? "");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    await onSave(title);
    setBusy(false);
  }

  return (
    <form className="hd-form" onSubmit={(event) => void submit(event)} noValidate>
      <TitleField used={titles} initial={current} disabled={busy} onChange={setTitle} />
      <div className="hd-actions">
        <button type="submit" className="hd-btn hd-btn--primary" disabled={busy} aria-busy={busy || undefined}>
          {t("common.save")}
        </button>
      </div>
    </form>
  );
}

interface ChooseDayProps {
  today: string;
  /** The day the meal is on; null for a ticked recipe. */
  current: string | null;
  onChoose: (day: string) => Promise<void>;
}

/** "Choose a day" and "Move": one of the next 14 days with one tap, or any date. */
export function ChooseDay({ today, current, onChoose }: ChooseDayProps) {
  const [date, setDate] = useState("");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  async function choose(day: string) {
    setBusy(true);
    await onChoose(day);
    setBusy(false);
  }

  return (
    <div className="hd-form">
      <div className="hd-day-choices">
        {daysToChoose(today, current).map(({ day, label }) => (
          <button key={day} type="button" className="hd-btn hd-btn--quiet" disabled={busy} onClick={() => void choose(day)}>
            {label}
          </button>
        ))}
      </div>
      <form
        className="hd-form"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (canMoveTo(date, today)) void choose(date);
          else setError(t("calendar.badDate"));
        }}
      >
        <TextField
          label={t("calendar.otherDay")}
          type="date"
          value={date}
          error={error}
          onChange={(event) => {
            setDate(event.target.value);
            setError(undefined);
          }}
        />
        <div className="hd-actions">
          <button type="submit" className="hd-btn hd-btn--primary" disabled={busy}>
            {t("calendar.chooseDate")}
          </button>
        </div>
      </form>
    </div>
  );
}
