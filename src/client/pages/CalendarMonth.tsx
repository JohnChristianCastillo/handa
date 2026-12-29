import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import type { KitchenCalendarResponse } from "../../shared/api";
import { t } from "../i18n";
import { arrowStep, dayParts, describeDay, formatMonth, groupByTitle } from "../lib/calendar";
import { addDays } from "../../shared/dates";

/** On phones a day has room for this many dots; on wide screens for this many names. */
const DOTS = 3;
const NAMES = 2;

interface MonthGridProps {
  /** The whole weeks of the month. */
  days: readonly string[];
  /** The first day of the month: the days of other months are muted. */
  first: string;
  today: string;
  chosen: string;
  /** A day the keyboard went to from another month. */
  focusOn: string | null;
  /** Null while loading: the days are there already, so the page does not jump. */
  planned: Pick<KitchenCalendarResponse, "meals" | "parties"> | null;
  /** Also gets a day outside this month, which opens that month. */
  onChoose: (day: string) => void;
}

/** A month as a grid of buttons. Tab goes to one day, the arrow keys go to the others. */
export function MonthGrid({ days, first, today, chosen, focusOn, planned, onChoose }: MonthGridProps) {
  const grid = useRef<HTMLDivElement>(null);
  const [arrived, setArrived] = useState({ chosen, day: chosen });
  // Choosing a day also takes the Tab stop there.
  const tabStop = arrived.chosen === chosen ? arrived.day : chosen;

  const focus = (day: string) => grid.current?.querySelector<HTMLElement>(`[data-day="${day}"]`)?.focus();
  useEffect(() => {
    if (focusOn) focus(focusOn);
  }, [focusOn]);

  function onKeyDown(event: KeyboardEvent, day: string) {
    const step = arrowStep(event.key);
    if (step === null || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    event.preventDefault();
    const to = addDays(day, step);
    if (!days.includes(to)) return onChoose(to);
    setArrived({ chosen, day: to });
    focus(to);
  }

  return (
    <div className="hd-tray hd-month">
      <div className="hd-month-weekdays" aria-hidden="true">
        {days.slice(0, 7).map((day) => (
          <span key={day}>{dayParts(day).weekday}</span>
        ))}
      </div>
      <div className="hd-month-days" role="group" aria-label={formatMonth(first, today)} aria-busy={planned === null} ref={grid}>
        {days.map((day) => {
          const parties = planned?.parties.filter((party) => party.day === day) ?? [];
          const meals = groupByTitle(planned?.meals.filter((meal) => meal.day === day) ?? []).flatMap((group) => group.meals);
          const more = parties.length + meals.length - NAMES;
          return (
            <button
              key={day}
              type="button"
              className={day.slice(0, 7) === first.slice(0, 7) ? "hd-month-day" : "hd-month-day hd-month-day--other"}
              data-day={day}
              aria-label={planned ? describeDay(day, today, parties, meals) : dayParts(day).date}
              aria-current={day === today ? "date" : undefined}
              aria-pressed={day === chosen}
              tabIndex={day === tabStop ? 0 : -1}
              onClick={() => onChoose(day)}
              onKeyDown={(event) => onKeyDown(event, day)}
            >
              <span className="hd-month-number">{Number(day.slice(8))}</span>
              <span className="hd-month-dots">
                {parties.slice(0, 1).map((party) => (
                  <span key={party.id} className="hd-month-party" data-theme={party.theme} />
                ))}
                {meals.slice(0, DOTS).map((meal) => (
                  <span key={meal.id} className="hd-month-dot" />
                ))}
              </span>
              <span className="hd-month-names">
                {parties.slice(0, NAMES).map((party) => (
                  <span key={party.id} className="hd-month-name">
                    <span className="hd-month-party" data-theme={party.theme} /> {party.name}
                  </span>
                ))}
                {meals.slice(0, Math.max(0, NAMES - parties.length)).map((meal) => (
                  <span key={meal.id} className={meal.done ? "hd-month-name hd-month-name--done" : "hd-month-name"}>
                    {meal.name}
                  </span>
                ))}
                {more > 0 ? <span className="hd-month-more">{t("calendar.moreMeals", { count: more })}</span> : null}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
