import { useId, useState } from "react";
import { Link, useSearchParams } from "react-router";
import type { AddMealRequest, CalendarMeal, KitchenCalendarResponse, KitchenResponse } from "../../shared/api";
import { addDays, isDay } from "../../shared/dates";
import { t } from "../i18n";
import { apiPath } from "../lib/api";
import { dayParts, formatDay, formatWeek, groupByTitle, weekOf } from "../lib/calendar";
import { errorMessage } from "../lib/errors";
import { cookingMeals, withoutMeal } from "../lib/kitchen";
import { useApiData } from "../lib/useApiData";
import { Dialog } from "../components/Dialog";
import { LoadError } from "../components/LoadError";
import { PartyLine, useCalendarChange } from "./CalendarParts";
import { KitchenPage, KitchenTabs, useKitchen } from "./Kitchen";
import { AddMeal, ChangeTitle, ChooseDay } from "./MealDialogs";
import { Loading, Shell } from "./Shell";

/** `/calendar`: the meals of one week. `?day=` is any day in that week, so the back button works; without it, this week. */
export function CalendarPage() {
  return <KitchenPage>{(view) => <Calendar view={view} />}</KitchenPage>;
}

const weekPath = (day: string) => `/calendar?day=${day}`;

function Calendar({ view }: { view: KitchenResponse }) {
  const [params] = useSearchParams();
  const asked = params.get("day");
  const days = weekOf(asked && isDay(asked) ? asked : view.today);
  const monday = days[0]!;
  return (
    <Shell visitor={view} area="kitchen">
      <KitchenTabs current="calendar" />
      <h1 className="hd-heading hd-week-title on-ground">{formatWeek(days, view.today)}</h1>
      <nav className="hd-week-nav" aria-label={t("calendar.weeks")}>
        <Link className="hd-btn hd-btn--quiet" to={weekPath(addDays(monday, -7))} aria-label={t("calendar.previousWeek")}>
          {t("calendar.previous")}
        </Link>
        <Link className="hd-btn hd-btn--quiet" to="/calendar">
          {t("kitchen.today")}
        </Link>
        <Link className="hd-btn hd-btn--quiet" to={weekPath(addDays(monday, 7))} aria-label={t("calendar.nextWeek")}>
          {t("calendar.next")}
        </Link>
      </nav>
      {/* A fresh one per week, so the meals of another week are never shown under these dates. */}
      <Week key={monday} days={days} view={view} />
    </Shell>
  );
}

type Pending = { kind: "add"; day: string } | { kind: "move"; meal: { id: string; name: string; day: string | null } } | { kind: "title"; meal: CalendarMeal };

function Week({ days, view }: { days: readonly string[]; view: KitchenResponse }) {
  const { today } = view;
  const { state, reload } = useApiData<KitchenCalendarResponse>(`/api/kitchen/calendar?from=${days[0]!}&to=${days.at(-1)!}`);
  const { change } = useKitchen();
  const run = useCalendarChange(reload);
  const [pending, setPending] = useState<Pending | null>(null);
  // The last dialog stays rendered while it closes, so its title does not jump.
  const [shown, setShown] = useState<Pending | null>(null);
  if (state.status === "loading") return <Loading />;
  if (state.status === "error") return <LoadError message={errorMessage(state.error)} />;

  const { meals, parties, titles } = state.data;
  const undated = cookingMeals(view);
  const close = () => setPending(null);
  const open = (next: Pending) => {
    setPending(next);
    setShown(next);
  };

  /** Closes the dialog once it is saved; when it fails, what was chosen stays. */
  async function add(meal: AddMealRequest, name: string) {
    if (await run(() => change("/meals", "POST", meal), t("calendar.added", { name, day: formatDay(meal.day, today) }))) close();
  }
  async function move({ id, name }: { id: string; name: string }, day: string) {
    if (await run(() => change(apiPath`/meals/${id}`, "PATCH", { day }), t("calendar.moved", { name, day: formatDay(day, today) }))) close();
  }
  async function setTitle({ id, name }: CalendarMeal, title: string) {
    const done = title ? t("calendar.titleSet", { name, title }) : t("calendar.titleGone", { name });
    if (await run(() => change(apiPath`/meals/${id}`, "PATCH", { title }), done)) close();
  }
  const actions: MealActions = {
    title: (meal) => open({ kind: "title", meal }),
    move: (meal) => open({ kind: "move", meal }),
    finish: ({ id, name }) => void run(() => change(apiPath`/meals/${id}/done`, "PUT", {}, (now) => withoutMeal(now, id)), t("cooking.finished", { name })),
    remove: ({ id, name }) => void run(() => change(apiPath`/meals/${id}`, "DELETE", undefined, (now) => withoutMeal(now, id)), t("calendar.removed", { name })),
  };

  return (
    <>
      <ol className="hd-tray hd-week">
        {days.map((day) => {
          const label = formatDay(day, today);
          const { weekday, date } = dayParts(day);
          return (
            <li key={day} className={day === today ? "hd-day hd-day--today" : "hd-day"}>
              <h2 className="hd-day-date">
                <Link to={`/calendar/${day}`} aria-label={day === today ? t("calendar.todayIs", { day: label }) : label}>
                  <span className="hd-day-weekday">{weekday}</span>
                  <span>{date}</span>
                  {day === today ? <span>{t("kitchen.today")}</span> : null}
                </Link>
              </h2>
              <div className="hd-day-meals">
                {parties
                  .filter((party) => party.day === day)
                  .map((party) => (
                    <PartyLine key={party.id} party={party} />
                  ))}
                {groupByTitle(meals.filter((meal) => meal.day === day)).map((group) => (
                  <div key={group.title ?? ""} className="hd-day-group">
                    {group.title ? <h3 className="hd-day-title">{group.title}</h3> : null}
                    <ul>
                      {group.meals.map((meal) => (
                        <MealRow key={meal.id} meal={meal} actions={actions} />
                      ))}
                    </ul>
                  </div>
                ))}
                <button type="button" className="hd-btn hd-btn--text hd-day-add" aria-label={t("calendar.addTo", { day: label })} onClick={() => open({ kind: "add", day })}>
                  {t("calendar.add")}
                </button>
              </div>
            </li>
          );
        })}
      </ol>

      {undated.length > 0 ? (
        <section className="hd-course hd-cooking" aria-labelledby="no-day">
          <div className="hd-course-head on-ground">
            <h2 className="hd-heading" id="no-day">
              {t("calendar.noDay")}
            </h2>
          </div>
          <ul className="hd-tray">
            {undated.map((meal) => (
              <li key={meal.id} className="hd-dish hd-undated">
                <h3 className="hd-dish-name">{meal.recipeId ? <Link to={`/recipes/${encodeURIComponent(meal.recipeId)}`}>{meal.name}</Link> : meal.name}</h3>
                <button type="button" className="hd-btn hd-btn--text" aria-label={t("calendar.chooseDayFor", { name: meal.name })} onClick={() => open({ kind: "move", meal })}>
                  {t("calendar.chooseDay")}
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <Dialog open={pending?.kind === "add"} onClose={close} title={shown?.kind === "add" ? t("calendar.addTo", { day: formatDay(shown.day, today) }) : ""}>
        {shown?.kind === "add" ? <AddMeal day={shown.day} titles={titles} onAdd={add} /> : null}
      </Dialog>
      <Dialog
        open={pending?.kind === "move"}
        onClose={close}
        title={shown?.kind === "move" ? t(shown.meal.day ? "calendar.moveTitle" : "calendar.chooseDayFor", { name: shown.meal.name }) : ""}
      >
        {shown?.kind === "move" ? <ChooseDay today={today} current={shown.meal.day} onChoose={(day) => move(shown.meal, day)} /> : null}
      </Dialog>
      <Dialog open={pending?.kind === "title"} onClose={close} title={shown?.kind === "title" ? t("calendar.titleFor", { name: shown.meal.name }) : ""}>
        {shown?.kind === "title" ? <ChangeTitle current={shown.meal.title} titles={titles} onSave={(title) => setTitle(shown.meal, title)} /> : null}
      </Dialog>
    </>
  );
}

interface MealActions {
  title: (meal: CalendarMeal) => void;
  move: (meal: CalendarMeal) => void;
  finish: (meal: CalendarMeal) => void;
  remove: (meal: CalendarMeal) => void;
}

/** One meal in the week. The name opens the day to cook from; "More" opens what else can be done with it. */
function MealRow({ meal, actions }: { meal: CalendarMeal; actions: MealActions }) {
  const [showMore, setShowMore] = useState(false);
  const moreId = useId();
  const { name, day, done } = meal;
  return (
    <li className={done ? "hd-day-meal hd-day-meal--done" : "hd-day-meal"}>
      <p className="hd-dish-name">
        <Link to={`/calendar/${day}`}>{name}</Link>
        {done ? <span className="hd-day-done"> {t("calendar.done")}</span> : null}
      </p>
      <button
        type="button"
        className="hd-btn hd-btn--text hd-day-more"
        aria-label={t("kitchen.moreFor", { name })}
        aria-expanded={showMore}
        aria-controls={moreId}
        onClick={() => setShowMore(!showMore)}
      >
        {showMore ? t("kitchen.less") : t("kitchen.more")}
      </button>
      <div className="hd-dish-actions hd-item-actions" id={moreId} hidden={!showMore}>
        {done ? null : (
          <>
            <button type="button" className="hd-btn hd-btn--text" onClick={() => actions.move(meal)}>
              {t("calendar.move")}
            </button>
            <button type="button" className="hd-btn hd-btn--text" onClick={() => actions.title(meal)}>
              {t("calendar.title.change")}
            </button>
            <button type="button" className="hd-btn hd-btn--text" onClick={() => actions.finish(meal)}>
              {t("cooking.done")}
            </button>
          </>
        )}
        <button type="button" className="hd-btn hd-btn--text" onClick={() => actions.remove(meal)}>
          {t("calendar.remove")}
        </button>
      </div>
    </li>
  );
}
