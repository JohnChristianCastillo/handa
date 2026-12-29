import { useId, useState } from "react";
import { matchKey } from "../../shared/names";
import { LIMITS } from "../../shared/rules";
import { t } from "../i18n";
import { titleChoices } from "../lib/calendar";
import { Suggestions, TextField } from "../components/Field";

interface TitleFieldProps {
  /** Titles used before in this kitchen. */
  used: readonly string[];
  initial?: string | null;
  disabled?: boolean;
  /** The title as it is now; "" is none. */
  onChange: (title: string) => void;
}

/** A meal's title: a button for the ones that are likely, where tapping the chosen one clears it, or a new one typed. */
export function TitleField({ used, initial, disabled, onChange }: TitleFieldProps) {
  const { buttons, rest } = titleChoices(used);
  const [chosen, setChosen] = useState(() => (initial ? buttons.find((title) => matchKey(title) === matchKey(initial)) : undefined) ?? "");
  const [typed, setTyped] = useState(chosen ? "" : (initial ?? ""));
  const listId = useId();

  // A button and typed text replace each other, so there is always one title.
  function set(nextChosen: string, nextTyped: string) {
    setChosen(nextChosen);
    setTyped(nextTyped);
    onChange(nextChosen || nextTyped.trim());
  }

  return (
    <>
      <div className="hd-field">
        <span className="hd-field-label" aria-hidden="true">
          {t("calendar.titleField")}
        </span>
        <div className="hd-title-choices" role="group" aria-label={t("calendar.titleField")}>
          {buttons.map((title) => (
            <button
              key={title}
              type="button"
              className="hd-btn hd-btn--quiet"
              aria-pressed={title === chosen}
              disabled={disabled}
              onClick={() => set(title === chosen ? "" : title, "")}
            >
              {title}
            </button>
          ))}
        </div>
      </div>
      <TextField
        label={t("calendar.newTitle")}
        value={typed}
        maxLength={LIMITS.mealTitle}
        list={rest.length > 0 ? listId : undefined}
        autoComplete="off"
        disabled={disabled}
        onChange={(event) => set("", event.target.value)}
      />
      {rest.length > 0 ? <Suggestions id={listId} names={rest} /> : null}
    </>
  );
}
