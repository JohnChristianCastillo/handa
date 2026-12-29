import { useId, useState } from "react";
import { Link, useNavigate } from "react-router";
import { scaleAmount, type Scale } from "../../shared/amounts";
import type { OwnRecipeResponse, OwnRecipesResponse } from "../../shared/api";
import { recipeSite } from "../../shared/recipe";
import { RECIPE_LEVELS, type RecipeLevel } from "../../shared/rules";
import { t } from "../i18n";
import { api, apiPath, ApiRequestError } from "../lib/api";
import { changeAnswer, dropAnswer } from "../lib/answers";
import { errorMessage } from "../lib/errors";
import { keepSaved } from "../lib/keepSaved";
import { canAddToParty, recipePhotoUrl, SCALE_OPTIONS, withoutRecipe } from "../lib/recipes";
import { useApiData } from "../lib/useApiData";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { IngredientList } from "../components/IngredientList";
import { LoadError } from "../components/LoadError";
import { Segments } from "../components/Segments";
import { useToast } from "../components/Toast";
import { AddToPartyDialog } from "./AddFromRecipe";
import { KitchenTabs } from "./Kitchen";
import { WEB } from "./Recipe";
import { RecipeFormDialog } from "./RecipeForm";
import { LimitLine } from "./RecipesPage";
import { Loading, Message, OpenShell, Shell, SignedOut } from "./Shell";

/** `/recipes/:recipeId`: one recipe to cook from, and for its owner to change. */
export function RecipePage({ recipeId }: { recipeId: string }) {
  const { state, reload, setData } = useApiData<OwnRecipeResponse>(apiPath`/api/recipes/${recipeId}`);
  if (state.status === "ready") return <RecipeView data={state.data} reload={reload} setData={setData} />;
  if (state.status === "loading") {
    return (
      <Shell area="kitchen">
        <Loading />
      </Shell>
    );
  }
  const code = state.error instanceof ApiRequestError ? state.error.code : "";
  if (code === "not_found") {
    return (
      <OpenShell>
        <Message title={t("recipes.notFoundTitle")}>
          <p>{t("recipes.notFound")}</p>
          <p>
            <Link to="/">{t("message.home")}</Link>
          </p>
        </Message>
      </OpenShell>
    );
  }
  const signedOut = code === "not_logged_in";
  return <Shell visitor={signedOut ? null : undefined}>{signedOut ? <SignedOut /> : <LoadError message={errorMessage(state.error)} />}</Shell>;
}

interface RecipeViewProps {
  data: OwnRecipeResponse;
  reload: () => Promise<void>;
  setData: (data: OwnRecipeResponse) => void;
}

function RecipeView({ data, reload, setData }: RecipeViewProps) {
  const show = (saved: OwnRecipeResponse) => {
    setData(saved);
    keepSaved(saved);
  };
  const { me, recipe, count, limit } = data;
  const mine = recipe.owner.id === me.id;
  const navigate = useNavigate();
  const toast = useToast();
  const [scale, setScale] = useState<Scale>("1");
  const [open, setOpen] = useState<"edit" | "delete" | "removePhoto" | "toParty" | null>(null);
  const [busy, setBusy] = useState(false);
  const path = apiPath`/api/recipes/${recipe.id}`;
  const course = t(`courseOne.${recipe.course}`);
  const link = recipe.url && WEB.test(recipe.url) ? recipe.url : null;
  const hasAmounts = recipe.ingredients.some((ingredient) => ingredient.amount);

  /** Runs a write; what goes wrong is shown as a toast. */
  async function run(action: () => Promise<void>) {
    setBusy(true);
    try {
      await action();
    } catch (error) {
      toast(errorMessage(error), "error");
      // The page may be out of date, e.g. when the limit was reached on another device.
      void reload();
    } finally {
      setBusy(false);
      setOpen(null);
    }
  }

  const share = (level: RecipeLevel) =>
    run(async () => show(await api<OwnRecipeResponse>(`${path}/shared`, { method: "PUT", body: { with: level } })));

  const removePhoto = () => run(async () => show(await api<OwnRecipeResponse>(`${path}/photo`, { method: "DELETE" })));

  const copy = () =>
    run(async () => {
      const copied = await api<OwnRecipeResponse>(`${path}/copy`, { method: "POST" });
      keepSaved(copied);
      toast(t("recipes.copied", { name: recipe.name }));
      navigate(`/recipes/${copied.recipe.id}`);
    });

  const remove = () =>
    run(async () => {
      await api<void>(path, { method: "DELETE" });
      dropAnswer(path);
      changeAnswer<OwnRecipesResponse>("/api/recipes", (list) => withoutRecipe(list, recipe.id));
      toast(t("recipes.deleted", { name: recipe.name }));
      navigate("/recipes", { replace: true });
    });

  return (
    <Shell visitor={data} area="kitchen">
      <KitchenTabs current="recipes" atPage={false} />
      {recipe.photoId ? (
        <img className="hd-recipe-photo" src={recipePhotoUrl(recipe.id, recipe.photoId, "full")} alt={t("recipes.photoOf", { name: recipe.name })} />
      ) : null}
      <h1 className="hd-title on-ground">{recipe.name}</h1>
      {recipe.serves ? <p className="hd-lead on-ground">{t("recipes.serves", { serves: scaleAmount(recipe.serves, scale) })}</p> : null}
      <p className="hd-lock on-ground">{mine ? course : t("recipes.courseBy", { course, name: recipe.owner.name })}</p>
      <div className="hd-recipe-actions">
        {mine ? (
          <button type="button" className="hd-btn hd-btn--quiet" disabled={busy} onClick={() => setOpen("edit")}>
            {t("party.edit")}
          </button>
        ) : count < limit ? (
          <button type="button" className="hd-btn hd-btn--quiet" disabled={busy} onClick={() => void copy()}>
            {t("recipes.copy")}
          </button>
        ) : (
          <LimitLine count={count} limit={limit} />
        )}
        {canAddToParty(recipe, me.id) ? (
          <button type="button" className="hd-btn hd-btn--quiet" disabled={busy} onClick={() => setOpen("toParty")}>
            {t("toParty.title")}
          </button>
        ) : null}
      </div>

      {recipe.ingredients.length > 0 ? (
        <section className="hd-course">
          <div className="hd-course-head on-ground">
            <h2 className="hd-heading">{t("recipes.ingredients")}</h2>
          </div>
          <div className="hd-tray hd-recipe-part">
            {hasAmounts ? <Segments label={t("recipes.scale")} options={SCALE_OPTIONS} value={scale} onChange={setScale} /> : null}
            <IngredientList ingredients={recipe.ingredients} scale={scale} />
          </div>
        </section>
      ) : null}

      {recipe.body || link ? (
        <section className="hd-course">
          <div className="hd-course-head on-ground">
            <h2 className="hd-heading">{t("recipes.text")}</h2>
          </div>
          <div className="hd-tray hd-recipe-part">
            {link ? (
              <a className="hd-btn hd-btn--primary hd-recipe-link" href={link} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">
                {t("recipe.open", { site: recipeSite(link) })}
              </a>
            ) : null}
            {recipe.body && scale !== "1" ? <p className="hd-dish-note">{t("recipes.textNotScaled")}</p> : null}
            {recipe.body ? <p className="hd-recipe-text">{recipe.body}</p> : null}
          </div>
        </section>
      ) : null}

      {mine ? (
        <section className="hd-course hd-tray hd-recipe-part">
          <WhoCanSee
            level={recipe.sharedWith}
            onChange={(level) => {
              // Not disabled while saving: that would take the keyboard focus away.
              if (!busy && level !== recipe.sharedWith) void share(level);
            }}
          />
          <div className="hd-dish-actions">
            {recipe.photoId ? (
              <button type="button" className="hd-btn hd-btn--text" disabled={busy} onClick={() => setOpen("removePhoto")}>
                {t("photo.remove")}
              </button>
            ) : null}
            <button type="button" className="hd-btn hd-btn--text hd-danger-text" disabled={busy} onClick={() => setOpen("delete")}>
              {t("recipes.delete")}
            </button>
          </div>
        </section>
      ) : null}

      <RecipeFormDialog
        open={open === "edit"}
        recipe={recipe}
        onClose={() => setOpen(null)}
        onSaved={(saved) => {
          show(saved);
          setOpen(null);
        }}
      />
      <AddToPartyDialog
        open={open === "toParty"}
        recipe={recipe}
        scale={scale}
        onClose={() => setOpen(null)}
        onAdded={(partyId) => navigate(`/p/${encodeURIComponent(partyId)}`)}
      />
      <ConfirmDialog
        open={open === "removePhoto"}
        title={t("photo.removeTitle", { name: recipe.name })}
        confirmLabel={t("photo.remove")}
        danger
        busy={busy}
        onClose={() => setOpen(null)}
        onConfirm={() => void removePhoto()}
      >
        <p>{t("recipes.removePhotoBody")}</p>
      </ConfirmDialog>
      <ConfirmDialog
        open={open === "delete"}
        title={t("confirm.deleteTitle", { name: recipe.name })}
        confirmLabel={t("recipes.delete")}
        danger
        busy={busy}
        onClose={() => setOpen(null)}
        onConfirm={() => void remove()}
      >
        <p>{recipe.sharedWith !== "me" ? t("recipes.deleteShared") : t("recipes.deleteBody")}</p>
      </ConfirmDialog>
    </Shell>
  );
}

const LEVEL_OPTIONS = RECIPE_LEVELS.map((value) => ({ value, label: t(`recipeLevel.${value}`) }));

/** "Who can see this": the owner's choice, with one line on what it means. */
function WhoCanSee({ level, onChange }: { level: RecipeLevel; onChange: (level: RecipeLevel) => void }) {
  const hintId = useId();
  return (
    <div className="hd-field hd-who-can-see">
      <span className="hd-field-label">{t("recipes.whoCanSee")}</span>
      <Segments label={t("recipes.whoCanSee")} options={LEVEL_OPTIONS} value={level} describedBy={hintId} onChange={onChange} />
      <p className="hd-field-hint" id={hintId}>
        {t(`recipeLevelHint.${level}`)}
      </p>
    </div>
  );
}
