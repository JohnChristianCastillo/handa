import { useEffect, useId, useState, type FormEvent } from "react";
import type { OwnRecipe, OwnRecipeResponse, OwnRecipesResponse } from "../../shared/api";
import { normaliseRecipeBody, normaliseRecipeUrl } from "../../shared/recipe";
import { LIMITS, type Course } from "../../shared/rules";
import { t } from "../i18n";
import { api, apiPath, ApiRequestError, upload } from "../lib/api";
import { errorMessage } from "../lib/errors";
import { focusFirstError } from "../lib/focus";
import { EMPTY_ROW, hasUnread, lengthError, NO_LIST, readUnread, rowsToSave, rowsWithoutName, type IngredientRow } from "../lib/ingredientRows";
import { photoForm, type PreparedPhoto } from "../lib/photo";
import { myIngredientNames, recipePhotoUrl } from "../lib/recipes";
import { useApiData } from "../lib/useApiData";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { Dialog } from "../components/Dialog";
import { SelectField, TextField } from "../components/Field";
import { useToast } from "../components/Toast";
import { COURSE_OPTIONS, PhotoField } from "./IdeaForm";
import { IngredientsPart } from "./IngredientRows";
import { RecipeLinkField, RecipeTextField } from "./Recipe";

interface RecipeFormDialogProps {
  open: boolean;
  /** The recipe to change, or null for a new one. */
  recipe: OwnRecipe | null;
  onClose: () => void;
  /** The recipe is saved; the dialog can go. */
  onSaved: (saved: OwnRecipeResponse) => void;
}

/** "Add a recipe" and "Edit the recipe". Asks before closing with something unsaved. */
export function RecipeFormDialog({ open, recipe, onClose, onSaved }: RecipeFormDialogProps) {
  const [dirty, setDirty] = useState(false);
  const [asking, setAsking] = useState(false);

  function requestClose() {
    if (dirty) setAsking(true);
    else onClose();
  }

  return (
    <>
      <Dialog open={open} onClose={requestClose} guarded={dirty} title={recipe ? t("recipes.editTitle") : t("recipes.add")}>
        <RecipeForm recipe={recipe} onDirty={setDirty} onCancel={requestClose} onSaved={onSaved} />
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
        <p>{t("recipes.discardBody")}</p>
      </ConfirmDialog>
    </>
  );
}

interface Values {
  name: string;
  course: Course;
  serves: string;
  ingredients: IngredientRow[];
  url: string;
  body: string;
}

function startValues(recipe: OwnRecipe | null): Values {
  const rows = recipe?.ingredients.map(({ id, name, amount }): IngredientRow => ({ id, name, amount: amount ?? "", have: false })) ?? [];
  return {
    name: recipe?.name ?? "",
    course: recipe?.course ?? "main",
    serves: recipe?.serves ?? "",
    ingredients: rows.length > 0 ? rows : [EMPTY_ROW],
    url: recipe?.url ?? "",
    body: recipe?.body ?? "",
  };
}

/** What the API gets. The link is checked apart, because it can be refused. */
function toSave(values: Values, known: ReadonlySet<string>) {
  return {
    name: values.name.trim(),
    course: values.course,
    serves: values.serves.trim() || null,
    body: normaliseRecipeBody(values.body),
    ingredients: rowsToSave(values.ingredients).map(({ id, name, amount }) => ({
      // An id that is gone on the server becomes a new row.
      ...(id && known.has(id) ? { id } : {}),
      name,
      amount: amount || null,
    })),
  };
}

const idsOf = (recipe: OwnRecipe | null) => new Set(recipe?.ingredients.map((ingredient) => ingredient.id));

interface RecipeFormProps {
  recipe: OwnRecipe | null;
  onDirty: (dirty: boolean) => void;
  onCancel: () => void;
  onSaved: (saved: OwnRecipeResponse) => void;
}

function RecipeForm({ recipe, onDirty, onCancel, onSaved }: RecipeFormProps) {
  const toast = useToast();
  const rowsId = useId();
  const [values, setValues] = useState(() => startValues(recipe));
  const [start] = useState(values);
  const [pasted, setPasted] = useState(NO_LIST);
  // The version this form changes, and the ingredients that one has. Moves on
  // only when someone chooses to save over a newer version.
  const [base, setBase] = useState(() => ({ updatedAt: recipe?.updatedAt ?? 0, ids: idsOf(recipe) }));
  const [photo, setPhoto] = useState<PreparedPhoto | null>(null);
  const [preparing, setPreparing] = useState(false);
  const [nameError, setNameError] = useState<string>();
  const [urlError, setUrlError] = useState<string>();
  const [missing, setMissing] = useState<ReadonlySet<number>>(new Set());
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Only for suggestions, so the form does not wait for it.
  const { state: list } = useApiData<OwnRecipesResponse>("/api/recipes");
  const names = list.status === "ready" ? myIngredientNames(list.data.recipes, list.data.me.id) : [];

  const content = (from: Values) => JSON.stringify([toSave(from, idsOf(recipe)), from.url.trim()]);
  // Rows that are not saved yet for another reason than being empty count as typed text too.
  const waiting = (from: Values) => from.ingredients.some((row) => row.duplicate || (!row.name.trim() && row.amount.trim()));
  const isChanged = (from: Values) => content(from) !== content(start) || waiting(from);
  const dirty = isChanged(values) || hasUnread(pasted.box) || photo !== null || preparing;
  useEffect(() => onDirty(dirty), [dirty, onDirty]);
  useEffect(() => () => onDirty(false), [onDirty]);

  function set(change: Partial<Values>) {
    setValues((now) => ({ ...now, ...change }));
  }

  /** The recipe was saved elsewhere after this form opened: keep what is typed, and let the person decide. */
  async function newerVersion(recipeId: string): Promise<string> {
    const latest = (await api<OwnRecipeResponse>(apiPath`/api/recipes/${recipeId}`)).recipe;
    setBase({ updatedAt: latest.updatedAt, ids: idsOf(latest) });
    return t("recipes.changed");
  }

  async function save(from: Values, url: string | null): Promise<OwnRecipeResponse> {
    const body = { ...toSave(from, base.ids), url };
    if (!recipe) return api<OwnRecipeResponse>("/api/recipes", { method: "POST", body });
    const path = apiPath`/api/recipes/${recipe.id}`;
    // Only a new photo: the recipe itself stays the version it is.
    if (!isChanged(from)) return api<OwnRecipeResponse>(path);
    return api<OwnRecipeResponse>(path, { method: "PATCH", body: { ...body, updatedAt: base.updatedAt } });
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (preparing || busy) return;
    setFormError(null);
    const typedUrl = values.url.trim();
    const url = typedUrl ? normaliseRecipeUrl(typedUrl) : null;
    // A list still in the paste field is read first. What it gives is used below, because the state follows later.
    const read = readUnread(values.ingredients, pasted, "recipe");
    const next = read ? { ...values, ingredients: read.rows } : values;
    if (read) {
      setValues((now) => ({ ...now, ingredients: read.rows }));
      setPasted(read.list);
    } else setPasted((now) => ({ ...now, notice: null }));
    const noName = rowsWithoutName(next.ingredients);
    if (!values.name.trim()) setNameError(t("recipes.nameRequired"));
    if (typedUrl && !url) setUrlError(t("recipe.badLink"));
    setMissing(noName);
    if (!values.name.trim() || (typedUrl && !url) || noName.size > 0 || next.ingredients.some((row) => lengthError(row))) {
      // A list that could not be read shows its own message, and the form scrolls to that.
      if (!read?.mustCheck) focusFirstError(event.currentTarget);
      return setFormError(t("recipes.checkFields"));
    }
    if (read?.mustCheck) return;
    setBusy(true);
    try {
      let saved = await save(next, url);
      if (photo) {
        try {
          saved = await upload<OwnRecipeResponse>(apiPath`/api/recipes/${saved.recipe.id}/photo`, photoForm(photo));
        } catch (error) {
          // The recipe is safe; its photo can be added again with "Edit".
          toast(t("photo.savedWithout", { name: saved.recipe.name, reason: errorMessage(error) }), "error");
        }
      }
      onSaved(saved);
    } catch (error) {
      if (recipe && error instanceof ApiRequestError && error.code === "recipe_changed") {
        setFormError(await newerVersion(recipe.id).catch(errorMessage));
      } else {
        setFormError(errorMessage(error));
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="hd-form" onSubmit={(event) => void submit(event)} noValidate>
      <TextField
        label={t("recipes.name")}
        value={values.name}
        maxLength={LIMITS.name}
        autoComplete="off"
        data-autofocus
        required
        error={nameError}
        onChange={(event) => {
          set({ name: event.target.value });
          setNameError(undefined);
        }}
      />
      <div className="hd-form-row">
        <SelectField
          label={t("idea.course")}
          value={values.course}
          options={COURSE_OPTIONS}
          onChange={(event) => set({ course: event.target.value as Course })}
        />
        <TextField
          label={t("recipes.servesField")}
          placeholder={t("recipes.servesExample")}
          value={values.serves}
          maxLength={LIMITS.serves}
          autoComplete="off"
          onChange={(event) => set({ serves: event.target.value })}
        />
      </div>
      <IngredientsPart
        id={rowsId}
        label={t("idea.ingredients")}
        rows={values.ingredients}
        onChange={(change) => setValues((now) => ({ ...now, ingredients: change(now.ingredients) }))}
        missing={missing}
        onMissing={setMissing}
        list={pasted}
        onList={setPasted}
        holder="recipe"
        withHave={false}
        names={names}
      />
      <RecipeLinkField
        value={values.url}
        error={urlError}
        onChange={(url) => {
          set({ url });
          setUrlError(undefined);
        }}
      />
      <RecipeTextField label={t("recipes.textField")} hint={t("recipes.textHint")} value={values.body} onChange={(body) => set({ body })} />
      <PhotoField
        photo={photo}
        current={recipe?.photoId ? recipePhotoUrl(recipe.id, recipe.photoId, "thumb") : null}
        disabled={busy}
        onPreparing={setPreparing}
        onChange={setPhoto}
      />
      {formError ? (
        <p className="hd-form-error" role="alert">
          {formError}
        </p>
      ) : null}
      <div className="hd-actions">
        <button type="submit" className="hd-btn hd-btn--primary" disabled={busy || preparing} aria-busy={busy || preparing || undefined}>
          {preparing ? t("photo.preparing") : busy && photo ? t("photo.uploading") : recipe ? t("common.save") : t("recipes.addButton")}
        </button>
        <button type="button" className="hd-btn hd-btn--quiet" onClick={onCancel}>
          {t("common.cancel")}
        </button>
      </div>
    </form>
  );
}
