import { useState } from "react";
import { Link, useNavigate } from "react-router";
import type { OwnRecipesResponse, OwnRecipeSummary } from "../../shared/api";
import type { Course } from "../../shared/rules";
import { joinList, t } from "../i18n";
import { apiPath, ApiRequestError } from "../lib/api";
import { downloadRecipes } from "../lib/download";
import { errorMessage } from "../lib/errors";
import { cookingMeals, withRecipe } from "../lib/kitchen";
import { filterRecipes, recipePhotoUrl, type RecipeFilter } from "../lib/recipes";
import { useApiData } from "../lib/useApiData";
import { SelectField, TextField } from "../components/Field";
import { LoadError } from "../components/LoadError";
import { Segments } from "../components/Segments";
import { useToast } from "../components/Toast";
import { Cooking } from "./Cooking";
import { COURSE_OPTIONS } from "./IdeaForm";
import { keepSaved } from "../lib/keepSaved";
import { kitchenError, KitchenTabs, useKitchen } from "./Kitchen";
import { Tick } from "./KitchenShopping";
import { NotFoundPage } from "./MessagePages";
import { RecipeFormDialog } from "./RecipeForm";
import { Loading, Shell, SignedOut } from "./Shell";

/** `/recipes`: my recipes and the ones shared with me. Without Kitchen access there is no such page. */
export function RecipesPage() {
  const { state } = useApiData<OwnRecipesResponse>("/api/recipes");
  if (state.status === "ready") return <RecipeList data={state.data} />;
  if (state.status === "loading") {
    return (
      <Shell area="kitchen">
        <Loading />
      </Shell>
    );
  }
  const code = state.error instanceof ApiRequestError ? state.error.code : "";
  if (code === "not_found") return <NotFoundPage />;
  const signedOut = code === "not_logged_in";
  return <Shell visitor={signedOut ? null : undefined}>{signedOut ? <SignedOut /> : <LoadError message={errorMessage(state.error)} />}</Shell>;
}

/** Kept while the app is open, so coming back from a recipe shows the same list. */
let lastFilter: RecipeFilter = { text: "", course: "", mineOnly: true };

const COURSE_FILTER = [{ value: "", label: t("recipes.allCourses") }, ...COURSE_OPTIONS];

function RecipeList({ data }: { data: OwnRecipesResponse }) {
  const { me, recipes, count, limit } = data;
  const shared = recipes.length > count;
  const navigate = useNavigate();
  const toast = useToast();
  const { state: kitchen } = useKitchen();
  const together = kitchen.status === "ready" && kitchen.data.people.length > 1;
  const [filter, setFilterState] = useState(lastFilter);
  const [adding, setAdding] = useState(false);

  function setFilter(change: Partial<RecipeFilter>) {
    lastFilter = { ...filter, ...change };
    setFilterState(lastFilter);
  }

  const addDialog = (
    <RecipeFormDialog
      open={adding}
      recipe={null}
      onClose={() => setAdding(false)}
      onSaved={(saved) => {
        const { recipe } = saved;
        keepSaved(saved);
        toast(t("idea.added", { name: recipe.name }));
        navigate(`/recipes/${recipe.id}`);
      }}
    />
  );

  // A kitchen without recipes welcomes; "Look at shared recipes" opens the list on "All".
  if (count === 0 && (filter.mineOnly || !shared)) {
    return (
      <Shell visitor={data} area="kitchen">
        <KitchenTabs current="recipes" />
        <h1 className="hd-title hd-kitchen-title on-ground">{t("kitchen.title")}</h1>
        <p className="hd-lead on-ground">{t(together ? "kitchen.aboutTogether" : "kitchen.about")}</p>
        <div className="hd-actions hd-kitchen-welcome on-ground">
          <button type="button" className="hd-btn hd-btn--quiet" onClick={() => setAdding(true)}>
            {t("kitchen.addFirst")}
          </button>
          {shared ? (
            <button type="button" className="hd-btn hd-btn--text" onClick={() => setFilter({ text: "", course: "", mineOnly: false })}>
              {t("kitchen.lookShared")}
            </button>
          ) : null}
        </div>
        <Cooking />
        {addDialog}
      </Shell>
    );
  }

  const shown = filterRecipes(recipes, filter, me.id);
  return (
    <Shell visitor={data} area="kitchen">
      <KitchenTabs current="recipes" />
      <h1 className="hd-title hd-kitchen-title on-ground">{t("recipes.title")}</h1>
      {count < limit ? (
        <button type="button" className="hd-btn hd-btn--quiet" onClick={() => setAdding(true)}>
          {t("recipes.add")}
        </button>
      ) : (
        <LimitLine count={count} limit={limit} />
      )}
      <div className="hd-recipe-count on-ground">
        {count < limit ? <span className="hd-muted">{t("recipes.count", { count, limit })}</span> : null}
        {count > 0 ? <DownloadButton owner={me.name} /> : null}
      </div>

      <Cooking />

      {recipes.length > 0 ? (
        <div className="hd-panel hd-recipe-filter" role="search">
          <TextField
            label={t("recipes.search")}
            type="search"
            value={filter.text}
            autoComplete="off"
            onChange={(event) => setFilter({ text: event.target.value })}
          />
          <SelectField
            label={t("idea.course")}
            value={filter.course}
            options={COURSE_FILTER}
            onChange={(event) => setFilter({ course: event.target.value as Course | "" })}
          />
          <Segments
            label={t("recipes.whose")}
            options={[
              { value: "mine", label: t("recipes.mine") },
              { value: "all", label: t("recipes.all") },
            ]}
            value={filter.mineOnly ? "mine" : "all"}
            onChange={(value) => setFilter({ mineOnly: value === "mine" })}
          />
        </div>
      ) : null}

      <ul className="hd-tray hd-recipe-list">
        {shown.map((recipe) => (
          <RecipeRow key={recipe.id} recipe={recipe} mine={recipe.owner.id === me.id} />
        ))}
        {shown.length === 0 ? <li className="hd-empty">{emptyText(data, filter)}</li> : null}
      </ul>

      {addDialog}
    </Shell>
  );
}

function emptyText({ recipes, me }: OwnRecipesResponse, filter: RecipeFilter): string {
  if (!filter.mineOnly) return t("recipes.noMatch");
  // Only say "look in All" when that helps.
  return filterRecipes(recipes, { ...filter, mineOnly: false }, me.id).length > 0 ? t("recipes.noMatchMine") : t("recipes.noMatch");
}

function RecipeRow({ recipe, mine }: { recipe: OwnRecipeSummary; mine: boolean }) {
  const course = t(`courseOne.${recipe.course}`);
  const { state, change } = useKitchen();
  const toast = useToast();
  const onList = state.status === "ready" && cookingMeals(state.data).some((meal) => meal.recipeId === recipe.id);

  async function toggle() {
    const now = Date.now();
    try {
      await change(apiPath`/recipes/${recipe.id}`, onList ? "DELETE" : "PUT", {}, (view) => withRecipe(view, recipe, !onList, now));
    } catch (error) {
      toast(kitchenError(error), "error");
    }
  }

  return (
    <li className="hd-recipe-row">
      <Tick checked={onList} label={t("recipes.onList", { name: recipe.name })} disabled={state.status !== "ready"} onClick={() => void toggle()} />
      <Link to={`/recipes/${recipe.id}`} className="hd-dish-main hd-recipe-row-link">
        {recipe.photoId ? <img className="hd-plate" src={recipePhotoUrl(recipe.id, recipe.photoId, "thumb")} alt="" loading="lazy" /> : null}
        <div>
          <h2 className="hd-dish-name">{recipe.name}</h2>
          <p className="hd-dish-note">{mine ? ownLine(recipe, course) : t("recipes.courseBy", { course, name: recipe.owner.name })}</p>
        </div>
      </Link>
    </li>
  );
}

/** Under my own recipe: its course, and who else can read it. */
function ownLine({ sharedWith }: OwnRecipeSummary, course: string): string {
  if (sharedWith === "me") return course;
  return t(sharedWith === "kitchen" ? "recipes.courseKitchen" : "recipes.courseEveryone", { course });
}

/** In place of "Add a recipe" and "Copy to my recipes" when there is no room. */
export function LimitLine({ count, limit }: { count: number; limit: number }) {
  return <p className="on-ground hd-recipe-limit">{t("recipes.full", { count, limit })}</p>;
}

/** "Download my recipes": says how far it is, because photos load one by one. */
function DownloadButton({ owner }: { owner: string }) {
  const toast = useToast();
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [busy, setBusy] = useState(false);

  async function download() {
    setBusy(true);
    try {
      const missing = await downloadRecipes(owner, (done, total) => setProgress({ done, total }));
      if (missing.length > 0) toast(t("recipeFile.missingToast", { names: joinList(missing) }), "error");
    } catch (error) {
      toast(errorMessage(error), "error");
    } finally {
      setBusy(false);
      setProgress(null);
    }
  }

  return (
    <button type="button" className="hd-btn hd-btn--text" disabled={busy} aria-busy={busy || undefined} onClick={() => void download()}>
      {progress ? t("recipeFile.progress", progress) : t("recipeFile.button")}
    </button>
  );
}
