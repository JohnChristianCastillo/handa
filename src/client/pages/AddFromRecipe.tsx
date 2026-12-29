import { useState, type FormEvent } from "react";
import { Link } from "react-router";
import type { Scale } from "../../shared/amounts";
import type { AddFromRecipeRequest, AddFromRecipeResponse, MeResponse, OwnRecipesResponse, OwnRecipeSummary, Party } from "../../shared/api";
import { canAddIdea, partyPhase, type Course } from "../../shared/rules";
import { t } from "../i18n";
import { keepAnswer } from "../lib/answers";
import { api, apiPath } from "../lib/api";
import { formatWhen } from "../lib/dates";
import { errorMessage } from "../lib/errors";
import { canAddToParty, filterRecipes, recipePhotoUrl, SCALE_OPTIONS } from "../lib/recipes";
import { useApiData, useNow } from "../lib/useApiData";
import { Dialog } from "../components/Dialog";
import { CheckboxField, SelectField, TextField } from "../components/Field";
import { Segments } from "../components/Segments";
import { LoadingText } from "../components/LoadingText";
import { useToast } from "../components/Toast";

interface RecipeToAdd {
  id: string;
  name: string;
  course: Course;
}

interface AddStepProps {
  recipe: RecipeToAdd;
  /** The parties to choose from; with only `fixed` there is nothing to choose. */
  parties: readonly Party[];
  fixed: boolean;
  now: number;
  initialScale: Scale;
  onAdded: (view: AddFromRecipeResponse) => void;
  onBack: () => void;
  backLabel: string;
}

/** The last step from both sides: which party, how much, and whether I make it. */
function AddStep({ recipe, parties, fixed, now, initialScale, onAdded, onBack, backLabel }: AddStepProps) {
  const toast = useToast();
  const [partyId, setPartyId] = useState(parties[0]?.id ?? "");
  const [scale, setScale] = useState(initialScale);
  const [claim, setClaim] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The chosen party can start while this is open.
  const party = parties.find((one) => one.id === partyId) ?? parties[0];
  if (!party) return <p>{t("toParty.none")}</p>;
  const chosen = party;

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const body: AddFromRecipeRequest = { recipeId: recipe.id, scale, claim };
      const view = await api<AddFromRecipeResponse>(apiPath`/api/parties/${chosen.id}/ideas/from-recipe`, { method: "POST", body });
      keepAnswer(apiPath`/api/parties/${chosen.id}`, view);
      if (view.photoFailed) toast(t("toParty.withoutPhoto", { name: recipe.name }), "error");
      else toast(t("toParty.added", { name: recipe.name, party: chosen.name }));
      onAdded(view);
    } catch (failure) {
      setError(errorMessage(failure));
      setBusy(false);
    }
  }

  return (
    <form className="hd-form" onSubmit={submit} noValidate>
      <div>
        <h3 className="hd-dish-name">{recipe.name}</h3>
        <p className="hd-dish-note">{t("toParty.about", { course: t(`course.${recipe.course}`) })}</p>
      </div>
      {fixed ? null : (
        <SelectField
          label={t("toParty.party")}
          hint={formatWhen(party.startsAt, now)}
          value={party.id}
          options={parties.map((one) => ({ value: one.id, label: one.name }))}
          onChange={(event) => setPartyId(event.target.value)}
        />
      )}
      <div className="hd-field">
        <span className="hd-field-label" aria-hidden="true">
          {t("recipes.scale")}
        </span>
        <Segments label={t("recipes.scale")} options={SCALE_OPTIONS} value={scale} disabled={busy} onChange={setScale} />
      </div>
      <CheckboxField
        label={t("toParty.claim")}
        hint={claim && partyPhase(party, now) === "locked" ? t("idea.claimLocked") : t("idea.claimHint")}
        checked={claim}
        onChange={(event) => setClaim(event.target.checked)}
      />
      {error ? (
        <p className="hd-form-error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="hd-actions">
        <button type="submit" className="hd-btn hd-btn--primary" disabled={busy} aria-busy={busy || undefined}>
          {t("toParty.submit")}
        </button>
        <button type="button" className="hd-btn hd-btn--quiet" onClick={onBack}>
          {backLabel}
        </button>
      </div>
    </form>
  );
}

function Status({ error }: { error?: unknown }) {
  return error === undefined ? <LoadingText role="status" /> : <p role="alert">{errorMessage(error)}</p>;
}

interface AddToPartyDialogProps {
  open: boolean;
  recipe: RecipeToAdd;
  /** The scale the recipe is shown at. */
  scale: Scale;
  onClose: () => void;
  onAdded: (partyId: string) => void;
}

/** "Add to a party" on a recipe. */
export function AddToPartyDialog({ open, onClose, ...rest }: AddToPartyDialogProps) {
  return (
    <Dialog open={open} onClose={onClose} title={t("toParty.title")}>
      <ToParty {...rest} onClose={onClose} />
    </Dialog>
  );
}

function ToParty({ recipe, scale, onClose, onAdded }: Omit<AddToPartyDialogProps, "open">) {
  const { state } = useApiData<MeResponse>("/api/me");
  const now = useNow(state.status === "ready" ? state.data.now : undefined);
  if (state.status === "loading") return <Status />;
  if (state.status === "error") return <Status error={state.error} />;
  const { me, upcoming } = state.data;
  // A party that has started is still "upcoming" for a while, but takes no new dishes.
  const parties = upcoming.filter((party) => canAddIdea({ kind: "guest", personId: me.id }, party, now) === null);
  return (
    <AddStep
      recipe={recipe}
      parties={parties}
      fixed={false}
      now={now}
      initialScale={scale}
      onAdded={(view) => onAdded(view.party.id)}
      onBack={onClose}
      backLabel={t("common.cancel")}
    />
  );
}

interface ChooseRecipeDialogProps {
  open: boolean;
  party: Party;
  now: number;
  onClose: () => void;
  onAdded: (view: AddFromRecipeResponse) => void;
}

/** "Choose from my recipes" in a party: find one, then the same step as from the recipe. */
export function ChooseRecipeDialog({ open, onClose, ...rest }: ChooseRecipeDialogProps) {
  return (
    <Dialog open={open} onClose={onClose} title={t("fromRecipes.title")}>
      <ChooseRecipe {...rest} />
    </Dialog>
  );
}

function ChooseRecipe({ party, now, onAdded }: Omit<ChooseRecipeDialogProps, "open" | "onClose">) {
  const { state } = useApiData<OwnRecipesResponse>("/api/recipes");
  const [text, setText] = useState("");
  const [whose, setWhose] = useState<"mine" | "all">("mine");
  const [picked, setPicked] = useState<RecipeToAdd | null>(null);

  if (picked) {
    return (
      <AddStep
        recipe={picked}
        parties={[party]}
        fixed
        now={now}
        initialScale="1"
        onAdded={onAdded}
        onBack={() => setPicked(null)}
        backLabel={t("fromRecipes.back")}
      />
    );
  }
  if (state.status === "loading") return <Status />;
  if (state.status === "error") return <Status error={state.error} />;

  const { me } = state.data;
  // Not the ones shared with only my kitchen.
  const recipes = state.data.recipes.filter((recipe) => canAddToParty(recipe, me.id));
  if (recipes.length === 0) {
    return (
      <p>
        {t("fromRecipes.none")} <Link to="/recipes">{t("fromRecipes.toRecipes")}</Link>
      </p>
    );
  }
  const others = recipes.some((recipe) => recipe.owner.id !== me.id);
  const mineToo = recipes.some((recipe) => recipe.owner.id === me.id);
  const mineOnly = others && mineToo && whose === "mine";
  const shown = filterRecipes(recipes, { text, course: "", mineOnly }, me.id);
  return (
    <div className="hd-form">
      <TextField label={t("recipes.search")} type="search" value={text} autoComplete="off" onChange={(event) => setText(event.target.value)} />
      {others && mineToo ? (
        <Segments
          label={t("recipes.whose")}
          options={[
            { value: "mine", label: t("recipes.mine") },
            { value: "all", label: t("recipes.all") },
          ]}
          value={whose}
          onChange={setWhose}
        />
      ) : null}
      {shown.length === 0 ? <p>{t("recipes.noMatch")}</p> : null}
      <RecipeChoices recipes={shown} meId={me.id} onPick={setPicked} />
    </div>
  );
}

/** Recipes to choose one from: the whole row is the button. */
export function RecipeChoices({ recipes, meId, onPick }: { recipes: readonly OwnRecipeSummary[]; meId: string; onPick: (recipe: OwnRecipeSummary) => void }) {
  return (
    <ul className="hd-choose">
      {recipes.map((recipe) => {
        const course = t(`courseOne.${recipe.course}`);
        return (
          <li key={recipe.id}>
            <button type="button" className="hd-dish-main hd-choose-row" onClick={() => onPick(recipe)}>
              {recipe.photoId ? <img className="hd-plate" src={recipePhotoUrl(recipe.id, recipe.photoId, "thumb")} alt="" loading="lazy" /> : null}
              <span>
                <span className="hd-dish-name">{recipe.name}</span>
                <span className="hd-dish-note">{recipe.owner.id === meId ? course : t("recipes.courseBy", { course, name: recipe.owner.name })}</span>
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
