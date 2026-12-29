import { useState } from "react";
import { Link, useParams } from "react-router";
import type { Scale } from "../../shared/amounts";
import type { DayMeal, KitchenDayResponse, KitchenResponse } from "../../shared/api";
import { isDay } from "../../shared/dates";
import { recipeSite } from "../../shared/recipe";
import { t } from "../i18n";
import { apiPath } from "../lib/api";
import { formatDay, groupByTitle } from "../lib/calendar";
import { errorMessage } from "../lib/errors";
import { withoutMeal, withScale } from "../lib/kitchen";
import { recipePhotoUrl, SCALE_OPTIONS } from "../lib/recipes";
import { useApiData } from "../lib/useApiData";
import { CAN_KEEP_SCREEN_ON, useKeepScreenOn } from "../lib/wakeLock";
import { CheckboxField } from "../components/Field";
import { IngredientList } from "../components/IngredientList";
import { LoadError } from "../components/LoadError";
import { Segments } from "../components/Segments";
import { PartyLine, useCalendarChange } from "./CalendarParts";
import { KitchenPage, KitchenTabs, useKitchen } from "./Kitchen";
import { NotFoundPage } from "./MessagePages";
import { WEB } from "./Recipe";
import { Loading, Shell } from "./Shell";

/** `/calendar/:day`: everything to cook that day, to read from an arm's length. */
export function DayPage() {
  const { day = "" } = useParams();
  if (!isDay(day)) return <NotFoundPage />;
  return <DayLoader key={day} day={day} />;
}

type Planned = ReturnType<typeof useApiData<KitchenDayResponse>>;

/** Asks for the day here, so it does not wait for the kitchen. */
function DayLoader({ day }: { day: string }) {
  const planned = useApiData<KitchenDayResponse>(apiPath`/api/kitchen/days/${day}`);
  return <KitchenPage>{(view) => <Day day={day} view={view} planned={planned} />}</KitchenPage>;
}

function Day({ day, view, planned }: { day: string; view: KitchenResponse; planned: Planned }) {
  const { state, reload, setData } = planned;
  const { change } = useKitchen();
  const run = useCalendarChange(reload);

  function setScale({ id }: DayMeal, scale: Scale) {
    if (state.status !== "ready") return;
    // Shown at once; loading the day again afterwards puts it right when saving failed.
    setData({ ...state.data, meals: state.data.meals.map((meal) => (meal.id === id ? { ...meal, scale } : meal)) });
    void run(() => change(apiPath`/meals/${id}`, "PATCH", { scale }, (now) => withScale(now, id, scale)));
  }
  const finish = ({ id, name }: DayMeal) =>
    void run(() => change(apiPath`/meals/${id}/done`, "PUT", {}, (now) => withoutMeal(now, id)), t("cooking.finished", { name }));

  return (
    <Shell visitor={view} area="kitchen">
      <KitchenTabs current="calendar" atPage={false} />
      <h1 className="hd-heading hd-week-title on-ground">{day === view.today ? t("calendar.todayIs", { day: formatDay(day, view.today) }) : formatDay(day, view.today)}</h1>
      <p className="hd-shared-line on-ground">
        <Link to={`/calendar?day=${day}`}>{t("calendar.toCalendar")}</Link>
      </p>
      {state.status === "loading" ? <Loading /> : null}
      {state.status === "error" ? <LoadError message={errorMessage(state.error)} /> : null}
      {state.status === "ready" ? (
        <>
          {state.data.parties.length > 0 ? (
            <div className="hd-tray hd-day-parties">
              {state.data.parties.map((party) => (
                <PartyLine key={party.id} party={party} />
              ))}
            </div>
          ) : null}
          {state.data.meals.length > 0 ? <KeepScreenOn /> : <p className="hd-lead on-ground">{t("calendar.nothing")}</p>}
          {groupByTitle(state.data.meals)
            .flatMap((group) => group.meals.map((meal) => ({ meal, title: group.title })))
            .map(({ meal, title }) => (
              <Meal key={meal.id} meal={meal} title={title} onScale={(scale) => setScale(meal, scale)} onFinish={() => finish(meal)} />
            ))}
        </>
      ) : null}
    </Shell>
  );
}

/** On by default, because hands are full or dirty while cooking. */
function KeepScreenOn() {
  const [on, setOn] = useState(true);
  useKeepScreenOn(on);
  if (!CAN_KEEP_SCREEN_ON) return null;
  return (
    <div className="hd-screen-on on-ground">
      <CheckboxField label={t("calendar.keepScreenOn")} checked={on} onChange={(event) => setOn(event.target.checked)} />
    </div>
  );
}

interface MealProps {
  meal: DayMeal;
  title: string | null;
  onScale: (scale: Scale) => void;
  onFinish: () => void;
}

function Meal({ meal, title, onScale, onFinish }: MealProps) {
  const { id, name, done, scale, ingredients, recipe } = meal;
  const link = recipe?.url && WEB.test(recipe.url) ? recipe.url : null;
  const headingId = `meal-${id}`;
  return (
    <section className={done ? "hd-course hd-cook-meal hd-cook-meal--done" : "hd-course hd-cook-meal"} aria-labelledby={headingId}>
      <div className="hd-tray hd-recipe-part">
        <div>
          {title ? <p className="hd-day-title">{title}</p> : null}
          <h2 className="hd-heading hd-cook-name" id={headingId}>
            {name}
          </h2>
        </div>
        {recipe?.photoId ? <img className="hd-recipe-photo" src={recipePhotoUrl(recipe.id, recipe.photoId, "full")} alt={t("recipes.photoOf", { name })} /> : null}
        {ingredients.length > 0 ? (
          <>
            {done ? null : <Segments label={t("cooking.scale", { name })} options={SCALE_OPTIONS} value={scale} onChange={onScale} />}
            <IngredientList ingredients={ingredients} scale={scale} />
          </>
        ) : null}
        {link ? (
          <a className="hd-btn hd-btn--primary hd-recipe-link" href={link} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">
            {t("recipe.open", { site: recipeSite(link) })}
          </a>
        ) : null}
        {recipe?.body && scale !== "1" ? <p className="hd-dish-note">{t("recipes.textNotScaled")}</p> : null}
        {recipe?.body ? <p className="hd-recipe-text">{recipe.body}</p> : null}
        <div className="hd-dish-actions">
          {done ? (
            <span className="hd-day-done">{t("calendar.done")}</span>
          ) : (
            <button type="button" className="hd-btn hd-btn--text" aria-label={t("calendar.doneCookingName", { name })} onClick={onFinish}>
              {t("cooking.done")}
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
