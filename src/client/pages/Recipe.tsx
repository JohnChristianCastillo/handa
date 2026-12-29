import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import type { Idea, Recipe, RecipeResponse } from "../../shared/api";
import { normaliseRecipeBody, normaliseRecipeUrl, recipeSite } from "../../shared/recipe";
import { LIMITS } from "../../shared/rules";
import { t } from "../i18n";
import { errorMessage } from "../lib/errors";
import { cleanRecipePaste } from "../lib/ingredients";
import type { PreparedPhoto } from "../lib/photo";
import { useApiData } from "../lib/useApiData";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { Dialog } from "../components/Dialog";
import { TextAreaField, TextField } from "../components/Field";
import { LoadingText } from "../components/LoadingText";
import { PhotoField } from "./IdeaForm";

/** Only links the Worker accepted are ever shown; this check is belt and braces. */
export const WEB = /^https?:\/\//i;

interface RecipeDialogProps {
  open: boolean;
  idea: Idea | null;
  /** GET address of the recipe. */
  path: string;
  onClose: () => void;
  /** Buttons below the recipe. */
  actions?: ReactNode;
}

/** "Recipe": the dish name, the link as a button and the typed text. It loads when opened. */
export function RecipeDialog({ open, idea, path, onClose, actions }: RecipeDialogProps) {
  return (
    <Dialog open={open} onClose={onClose} title={idea?.name ?? ""} actions={actions}>
      <RecipeBody path={path} />
    </Dialog>
  );
}

function RecipeBody({ path }: { path: string }) {
  const { state } = useApiData<RecipeResponse>(path);
  if (state.status === "loading") return <LoadingText />;
  if (state.status === "error") {
    return (
      <p className="hd-form-error" role="alert">
        {errorMessage(state.error)}
      </p>
    );
  }
  const { recipe } = state.data;
  if (!recipe) return <p>{t("recipe.gone")}</p>;
  return (
    <>
      {recipe.url && WEB.test(recipe.url) ? (
        <a className="hd-btn hd-btn--primary hd-recipe-link" href={recipe.url} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">
          {t("recipe.open", { site: recipeSite(recipe.url) })}
        </a>
      ) : null}
      {recipe.body ? <p className="hd-recipe-text">{recipe.body}</p> : null}
    </>
  );
}

export interface RecipeValues {
  url: string | null;
  body: string | null;
}

/**
 * What a save step answers: null when done, a message to show, or "" when the
 * dish changed meanwhile and the owner already closed the dialog and said so.
 */
type StepResult = string | null;

interface PhotoRecipeDialogProps {
  open: boolean;
  idea: Idea | null;
  /** GET and PUT address of the recipe. */
  path: string;
  /** Thumbnail address of today's photo, if any. */
  currentPhoto: string | null;
  saveRecipe: (recipe: RecipeValues) => Promise<StepResult>;
  savePhoto: (photo: PreparedPhoto) => Promise<StepResult>;
  /** Closes without asking: after saving, or when the person chose to lose the typed text. */
  onClose: () => void;
}

/** "Add photo or recipe" / "Edit photo and recipe": one dialog for the people who may change both. */
export function PhotoRecipeDialog({ open, idea, path, currentPhoto, saveRecipe, savePhoto, onClose }: PhotoRecipeDialogProps) {
  const [dirty, setDirty] = useState(false);
  const [asking, setAsking] = useState(false);

  function requestClose() {
    if (dirty) setAsking(true);
    else onClose();
  }

  return (
    <>
      <Dialog open={open} onClose={requestClose} guarded={dirty} title={t("recipe.editTitle", { name: idea?.name ?? "" })}>
        {idea ? (
          <RecipeEditor
            idea={idea}
            path={path}
            currentPhoto={currentPhoto}
            saveRecipe={saveRecipe}
            savePhoto={savePhoto}
            onDirty={setDirty}
            onCancel={requestClose}
            onDone={onClose}
          />
        ) : null}
      </Dialog>
      <ConfirmDialog
        open={open && asking}
        title={t("recipe.discardTitle")}
        confirmLabel={t("recipe.discard")}
        cancelLabel={t("recipe.keep")}
        danger
        onClose={() => setAsking(false)}
        onConfirm={() => {
          setAsking(false);
          onClose();
        }}
      >
        <p>{t("recipe.discardBody")}</p>
      </ConfirmDialog>
    </>
  );
}

interface RecipeEditorProps {
  idea: Idea;
  path: string;
  currentPhoto: string | null;
  saveRecipe: (recipe: RecipeValues) => Promise<StepResult>;
  savePhoto: (photo: PreparedPhoto) => Promise<StepResult>;
  onDirty: (dirty: boolean) => void;
  onCancel: () => void;
  onDone: () => void;
}

/** Loads today's recipe first when the dish has one, so the fields start filled. */
function RecipeEditor(props: RecipeEditorProps) {
  // Decided once: saving the recipe while the photo fails must not swap the form.
  const [load] = useState(props.idea.hasRecipe);
  if (!load) return <RecipeForm {...props} saved={null} />;
  return <LoadedRecipeForm {...props} />;
}

function LoadedRecipeForm(props: RecipeEditorProps) {
  const { state } = useApiData<RecipeResponse>(props.path, { fresh: true });
  if (state.status === "loading") return <LoadingText />;
  if (state.status === "error") {
    return (
      <p className="hd-form-error" role="alert">
        {errorMessage(state.error)}
      </p>
    );
  }
  return <RecipeForm {...props} saved={state.data.recipe} />;
}

function RecipeForm({ saved, currentPhoto, saveRecipe, savePhoto, onDirty, onCancel, onDone }: RecipeEditorProps & { saved: Recipe | null }) {
  // What the server has now; moves forward when the recipe is saved but the photo is not.
  const [baseline, setBaseline] = useState({ url: saved?.url ?? "", body: saved?.body ?? "" });
  const [url, setUrl] = useState(baseline.url);
  const [body, setBody] = useState(baseline.body);
  const [photo, setPhoto] = useState<PreparedPhoto | null>(null);
  const [urlError, setUrlError] = useState<string>();
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // True while a chosen or pasted photo is being made ready: saving waits for it.
  const [preparing, setPreparing] = useState(false);

  const recipeChanged = url.trim() !== baseline.url.trim() || (normaliseRecipeBody(body) ?? "") !== (normaliseRecipeBody(baseline.body) ?? "");
  useEffect(() => onDirty(recipeChanged), [recipeChanged, onDirty]);
  useEffect(() => () => onDirty(false), [onDirty]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (preparing) return;
    setFormError(null);
    const typedUrl = url.trim();
    const cleanUrl = typedUrl ? normaliseRecipeUrl(typedUrl) : null;
    if (typedUrl && !cleanUrl) return setUrlError(t("recipe.badLink"));
    setBusy(true);
    try {
      if (recipeChanged) {
        const result = await saveRecipe({ url: cleanUrl, body: normaliseRecipeBody(body) });
        if (result !== null) return setFormError(result || null);
        const now = { url: cleanUrl ?? "", body: normaliseRecipeBody(body) ?? "" };
        setBaseline(now);
        setUrl(now.url);
        setBody(now.body);
      }
      if (photo) {
        const result = await savePhoto(photo);
        if (result !== null) return setFormError(result || null);
      }
      onDone();
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="hd-form" onSubmit={(event) => void submit(event)} noValidate>
      <PhotoField photo={photo} current={currentPhoto} disabled={busy} onPreparing={setPreparing} onChange={setPhoto} />
      <RecipeLinkField
        value={url}
        error={urlError}
        onChange={(next) => {
          setUrl(next);
          setUrlError(undefined);
        }}
      />
      <RecipeTextField label={t("recipe.text")} hint={t("recipe.textHint")} value={body} onChange={setBody} />
      {formError ? (
        <p className="hd-form-error" role="alert">
          {formError}
        </p>
      ) : null}
      <div className="hd-actions">
        <button type="submit" className="hd-btn hd-btn--primary" disabled={busy || preparing} aria-busy={busy || preparing || undefined}>
          {preparing ? t("photo.preparing") : busy && photo ? t("photo.uploading") : t("common.save")}
        </button>
        <button type="button" className="hd-btn hd-btn--quiet" onClick={onCancel}>
          {t("common.cancel")}
        </button>
      </div>
    </form>
  );
}

interface RecipeLinkFieldProps {
  value: string;
  error: string | undefined;
  onChange: (value: string) => void;
}

/** "Link to the recipe (optional)". */
export function RecipeLinkField({ value, error, onChange }: RecipeLinkFieldProps) {
  return (
    <TextField
      label={t("recipe.link")}
      hint={t("recipe.linkHint")}
      error={error}
      value={value}
      inputMode="url"
      autoComplete="off"
      autoCapitalize="none"
      spellCheck={false}
      maxLength={LIMITS.recipeUrl}
      onChange={(event) => onChange(event.target.value)}
    />
  );
}

interface RecipeTextFieldProps {
  label: string;
  hint: string;
  value: string;
  onChange: (value: string) => void;
}

/** The recipe text. Checkbox signs, bullets and link addresses go from pasted text; the rest pastes as it is. */
export function RecipeTextField({ label, hint, value, onChange }: RecipeTextFieldProps) {
  return (
    <TextAreaField
      label={label}
      hint={hint}
      value={value}
      rows={10}
      maxLength={LIMITS.recipeBody}
      onChange={(event) => onChange(event.target.value)}
      onPaste={(event) => {
        const text = event.clipboardData.getData("text/plain");
        const room = LIMITS.recipeBody - value.length;
        const field = event.currentTarget;
        const { selectionStart: start, selectionEnd: end } = field;
        const clean = cleanRecipePaste(text).slice(0, room + (end - start));
        if (!text || clean === text) return;
        event.preventDefault();
        onChange(value.slice(0, start) + clean + value.slice(end));
        requestAnimationFrame(() => field.setSelectionRange(start + clean.length, start + clean.length));
      }}
    />
  );
}
