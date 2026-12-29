import { useEffect, useId, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import type { AddMealRequest, CalendarMeal, KitchenCalendarResponse, KitchenResponse } from "../../shared/api";
import { addDays, brusselsParts, isDay } from "../../shared/dates";
import { t } from "../i18n";
import { apiPath } from "../lib/api";
import { dayParts, formatDay, formatMonth, formatWeek, groupByTitle, monthOf, nextMonth, previousMonth, weekOf } from "../lib/calendar";
import { errorMessage } from "../lib/errors";
import { cookingMeals, withoutMeal } from "../lib/kitchen";
import { useApiData } from "../lib/useApiData";
import { Dialog } from "../components/Dialog";
import { LoadError } from "../components/LoadError";
import { Segments } from "../components/Segments";
import { PartyLine, useCalendarChange } from "./CalendarParts";
import { KitchenPage, KitchenTabs, useKitchen } from "./Kitchen";
import { MonthGrid } from "./CalendarMonth";
import { AddMeal, ChangeTitle, ChooseDay } from "./MealDialogs";
import { Loading, Shell } from "./Shell";

type CalendarView = "week" | "month";

const VIEW_KEY = "handa.calendarView";
const VIEW_OPTIONS = [
  { value: "week", label: t("calendar.view.week") },
  { value: "month", label: t("calendar.view.month") },
] as const;

function readView(): CalendarView {
  try {
    return window.localStorage.getItem(VIEW_KEY) === "month" ? "month" : "week";
  } catch {
    return "week";
  }
}

/**
 * `/calendar`: the meals of one week or one month. `?day=` is any day in it, so the
 * back button works; without it, today. Week or month is not in the address: it is
 * remembered on this device.
 */
export function CalendarPage() {
  const { state: kitchen } = useKitchen();
  const [params] = useSearchParams();
  const [shows, setShows] = useState(readView);
  // The server's day once it is known; until then the one this browser works out.
  const [guess] = useState(() => brusselsParts(Date.now()).date);
  const today = kitchen.status === "ready" ? kitchen.data.today : guess;
  const asked = params.get("day");
  const day = asked && isDay(asked) ? asked : today;
  const month = monthOf(day);
  const week = weekOf(day);
  const monthly = shows === "month";
  const days = monthly ? month.days : week;
  // Asked here, so it does not wait for the kitchen.
  const planned = useApiData<KitchenCalendarResponse>(`/api/kitchen/calendar?from=${days[0]!}&to=${days.at(-1)!}`);
  return <KitchenPage>{(view) => <Calendar {...{ view, day, month, week, shows, setShows, planned }} />}</KitchenPage>;
}

const dayPath = (day: string) => `/calendar?day=${day}`;

type Planned = ReturnType<typeof useApiData<KitchenCalendarResponse>>;

interface CalendarProps {
  view: KitchenResponse;
  day: string;
  /** The month and the week that day is in. */
  month: ReturnType<typeof monthOf>;
  week: string[];
  shows: CalendarView;
  setShows: (shows: CalendarView) => void;
  /** The meals of that month or week. */
  planned: Planned;
}

function Calendar({ view, day, month, week, shows, setShows, planned }: CalendarProps) {
  const { today } = view;
  const navigate = useNavigate();
  const monthly = shows === "month";
  const first = monthly ? month.first : week[0]!;
  const [previous, next] = monthly ? [previousMonth(first), nextMonth(first)] : [addDays(first, -7), addDays(first, 7)];
  const startOf = (one: string) => (monthly ? monthOf(one).first : weekOf(one)[0]!);
  const now = startOf(today);
  // The address without a day is today, so coming back to this month also chooses today.
  const pathTo = (start: string) => (start === now ? "/calendar" : dayPath(start));

  const heading = useRef<HTMLHeadingElement>(null);
  const todayTapped = useRef(false);
  useEffect(() => {
    // "Today" is gone now, and would take the keyboard's place on the page with it.
    if (todayTapped.current) heading.current?.focus();
    todayTapped.current = false;
  }, [first]);

  /** The day in the month to put the keyboard on, once that month is there. */
  const [focusOn, setFocusOn] = useState<string | null>(null);

  function show(next: CalendarView) {
    setShows(next);
    setFocusOn(null);
    try {
      window.localStorage.setItem(VIEW_KEY, next);
    } catch {
      // Storage is unavailable: the choice lasts until this page is left.
    }
  }
  function choose(chosen: string) {
    const sameMonth = startOf(chosen) === first;
    setFocusOn(sameMonth ? null : chosen);
    // Looking at days is one step back; another month is a step of its own.
    navigate(dayPath(chosen), { replace: sameMonth });
  }

  return (
    <Shell visitor={view} area="kitchen">
      <KitchenTabs current="calendar" />
      <div className="hd-calendar-head">
        <h1 className="hd-heading on-ground" ref={heading} tabIndex={-1}>
          {monthly ? formatMonth(first, today) : formatWeek(week, today)}
        </h1>
        <Segments label={t("calendar.view")} options={VIEW_OPTIONS} value={shows} onChange={show} />
        <nav className="hd-week-nav" aria-label={t(monthly ? "calendar.months" : "calendar.weeks")}>
          <Link className="hd-btn hd-btn--quiet" to={pathTo(previous)} aria-label={t(monthly ? "calendar.previousMonth" : "calendar.previousWeek")} onClick={() => setFocusOn(null)}>
            {t("calendar.previous")}
          </Link>
          <Link className="hd-btn hd-btn--quiet" to={pathTo(next)} aria-label={t(monthly ? "calendar.nextMonth" : "calendar.nextWeek")} onClick={() => setFocusOn(null)}>
            {t("calendar.next")}
          </Link>
          {/* Last, so the other two keep their place when it comes and goes. */}
          {first === now ? null : (
            <Link
              className="hd-btn hd-btn--quiet"
              to="/calendar"
              onClick={(event) => {
                setFocusOn(null);
                // With one of these keys it opens somewhere else, and this page stays.
                todayTapped.current = !(event.ctrlKey || event.metaKey || event.shiftKey || event.altKey);
              }}
            >
              {t("kitchen.today")}
            </Link>
          )}
        </nav>
      </div>
      {/* A fresh one per week or month, so the meals of another one are never shown under these dates. */}
      <Planner key={`${shows} ${first}`} days={monthly ? month.days : week} view={view} planned={planned} month={monthly ? { first, chosen: day, focusOn, choose } : null} />
    </Shell>
  );
}

type Pending = { kind: "add"; day: string } | { kind: "move"; meal: { id: string; name: string; day: string | null } } | { kind: "title"; meal: CalendarMeal };

interface PlannerProps {
  /** Every day on the page, from a Monday to a Sunday. */
  days: readonly string[];
  view: KitchenResponse;
  planned: Planned;
  /** The month to show as a grid, with only the chosen day in full; null shows every day in full. */
  month: { first: string; chosen: string; focusOn: string | null; choose: (day: string) => void } | null;
}

function Planner({ days, view, planned: { state, reload }, month }: PlannerProps) {
  const { today } = view;
  const { change } = useKitchen();
  const run = useCalendarChange(reload);
  const [pending, setPending] = useState<Pending | null>(null);
  // The last dialog stays rendered while it closes, so its title does not jump.
  const [shown, setShown] = useState<Pending | null>(null);
  const list = useRef<HTMLOListElement>(null);
  const dayTapped = useRef(false);
  const chosen = month?.chosen;
  useEffect(() => {
    // Below a long month the meals of the day can be off the screen.
    if (dayTapped.current) list.current?.scrollIntoView({ block: "nearest" });
    dayTapped.current = false;
  }, [chosen]);

  const grid = month ? (
    <MonthGrid
      days={days}
      first={month.first}
      today={today}
      chosen={month.chosen}
      focusOn={month.focusOn}
      planned={state.status === "ready" ? state.data : null}
      onChoose={(day) => {
        dayTapped.current = day !== month.chosen;
        month.choose(day);
      }}
    />
  ) : null;
  if (state.status !== "ready") {
    return (
      <>
        {grid}
        {state.status === "loading" ? <Loading /> : <LoadError message={errorMessage(state.error)} />}
      </>
    );
  }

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
      {grid}
      <ol className={month ? "hd-tray hd-week hd-week--chosen" : "hd-tray hd-week"} ref={list}>
        {(month ? [month.chosen] : days).map((day) => {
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

/** One meal on a day. The name opens the day to cook from; "More" opens what else can be done with it. */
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
