import { useEffect, useId, type ClipboardEvent } from "react";
import { t } from "../i18n";
import { TextAreaField } from "../components/Field";
import { maxRows, type ListHolder, type PasteText } from "../lib/ingredientRows";
import { isList, type PastedRow } from "../lib/ingredients";

interface PasteBoxProps {
  /** Kept by the form or window around it, which must not lose the text. */
  box: PasteText;
  onChange: (box: PasteText) => void;
  /** Reads the text into rows. */
  onRead: (text: string) => void;
  onCancel: () => void;
}

/** "Paste a list": a large field for a recipe's ingredient list, read when asked or when its form is saved. */
export function PasteBox({ box, onChange, onRead, onCancel }: PasteBoxProps) {
  const id = useId();

  useEffect(() => document.getElementById(id)?.focus(), [id]);

  return (
    <div className="hd-paste">
      <TextAreaField
        id={id}
        label={t("paste.label")}
        hint={t("paste.hint")}
        error={box.error}
        rows={8}
        value={box.text}
        onChange={(event) => onChange({ text: event.target.value })}
      />
      <div className="hd-actions">
        <button type="button" className="hd-btn hd-btn--primary" onClick={() => onRead(box.text)}>
          {t("paste.read")}
        </button>
        <button type="button" className="hd-btn hd-btn--quiet" onClick={onCancel}>
          {t("common.cancel")}
        </button>
      </div>
    </div>
  );
}

/**
 * For an ingredient name field: text of two or more lines is read as a list
 * at once; anything else pastes as usual.
 */
export function pasteListHandler(onPasteList: ((text: string) => void) | undefined) {
  if (!onPasteList) return undefined;
  return (event: ClipboardEvent<HTMLInputElement>) => {
    const text = event.clipboardData.getData("text/plain");
    if (!isList(text)) return;
    event.preventDefault();
    onPasteList(text);
  };
}

interface RowNotesProps {
  row: PastedRow;
  /** Names the row for screen readers, e.g. "Ingredient 3". */
  rowName: string;
  onPutBack: () => void;
  onAddAnyway: () => void;
}

/** "Left out: minced" and "Already on the list", each with its button on the same line. */
export function RowNotes({ row, rowName, onPutBack, onAddAnyway }: RowNotesProps) {
  return (
    <>
      {row.leftOut ? (
        <p className="hd-read-note">
          <span>{t("paste.leftOut", { words: row.leftOut })}</span>
          <button type="button" className="hd-btn hd-btn--text" onClick={onPutBack}>
            {t("paste.putBack")}
            <span className="hd-visually-hidden"> ({rowName})</span>
          </button>
        </p>
      ) : null}
      {row.duplicate ? (
        <p className="hd-read-note">
          <span>{t("paste.duplicate")}</span>
          <button type="button" className="hd-btn hd-btn--text" onClick={onAddAnyway}>
            {t("paste.addAnyway")}
            <span className="hd-visually-hidden"> ({rowName})</span>
          </button>
        </p>
      ) : null}
    </>
  );
}

interface ReadSummaryProps {
  headings: readonly string[];
  notFitting: number;
  holder?: ListHolder;
}

/** What reading left aside: headings, and lines beyond the room on the dish or recipe. */
export function ReadSummary({ headings, notFitting, holder = "dish" }: ReadSummaryProps) {
  if (headings.length === 0 && notFitting === 0) return null;
  const recipe = holder === "recipe";
  const max = maxRows(holder);
  return (
    <div className="hd-read-summary" role="status">
      {headings.length > 0 ? <p className="hd-read-note">{t("paste.headings", { headings: headings.join(", ") })}</p> : null}
      {notFitting > 0 ? (
        <p className="hd-read-note hd-read-note--warn">
          {notFitting === 1
            ? t(recipe ? "paste.notFittingOneRecipe" : "paste.notFittingOne", { max })
            : t(recipe ? "paste.notFittingRecipe" : "paste.notFitting", { n: notFitting, max })}
        </p>
      ) : null}
    </div>
  );
}
