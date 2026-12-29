// Days, weeks and titles of the meal calendar. No DOM types, so the tests can use it.

import type { CalendarMeal, CalendarParty } from "../../shared/api";
import { addDays, isDay, mondayOf } from "../../shared/dates";
import { matchKey } from "../../shared/names";
import { t } from "../i18n";

// A day has no time, so it is formatted as midnight UTC, in UTC.
const format = (options: Intl.DateTimeFormatOptions) => {
  const formatter = new Intl.DateTimeFormat("en-GB", { ...options, timeZone: "UTC" });
  return (day: string) => formatter.format(new Date(`${day}T00:00:00Z`)).replace(",", "");
};
const weekday = format({ weekday: "short" });
const shortDate = format({ day: "numeric", month: "short" });
const date = format({ day: "numeric", month: "long" });
const monthName = format({ month: "long" });
const fullDay = format({ weekday: "long", day: "numeric", month: "long" });
const yearOf = (day: string) => day.slice(0, 4);

/** "Fri" and "1 Jan", for the left column of the week. */
export function dayParts(day: string): { weekday: string; date: string } {
  return { weekday: weekday(day), date: shortDate(day) };
}

/** "Friday 1 January"; with the year when it is not this year. */
export function formatDay(day: string, today: string): string {
  return yearOf(day) === yearOf(today) ? fullDay(day) : `${fullDay(day)} ${yearOf(day)}`;
}

/** The seven days from Monday of the week this day is in. */
export function weekOf(day: string): string[] {
  const monday = mondayOf(day);
  return Array.from({ length: 7 }, (_, index) => addDays(monday, index));
}

/** "4 to 10 January", "28 December to 3 January"; with the year when no day of it is in this year. */
export function formatWeek(days: readonly string[], today: string): string {
  const [first, last] = [days[0]!, days.at(-1)!];
  const from = first.slice(0, 7) === last.slice(0, 7) ? String(Number(first.slice(8))) : date(first);
  const week = t("calendar.week", { from, to: date(last) });
  return [first, last].some((day) => yearOf(day) === yearOf(today)) ? week : `${week} ${yearOf(last)}`;
}

/** The month a day is in: its first day, and the days of its whole weeks from Monday, so also some of the months around it. */
export function monthOf(day: string): { first: string; days: string[] } {
  const first = `${day.slice(0, 7)}-01`;
  const next = nextMonth(first);
  const days: string[] = [];
  for (let monday = mondayOf(first); monday < next; monday = addDays(monday, 7)) days.push(...weekOf(monday));
  return { first, days };
}

/** The first day of the month after the one that starts on this day. */
export function nextMonth(first: string): string {
  return `${addDays(first, 31).slice(0, 7)}-01`;
}

/** The first day of the month before the one that starts on this day. */
export function previousMonth(first: string): string {
  return `${addDays(first, -1).slice(0, 7)}-01`;
}

/** "December"; with the year when it is not this year. */
export function formatMonth(day: string, today: string): string {
  return yearOf(day) === yearOf(today) ? monthName(day) : `${monthName(day)} ${yearOf(day)}`;
}

/** What a day of the month says to screen readers: the date and everything planned. */
export function describeDay(day: string, today: string, parties: readonly Pick<CalendarParty, "name">[], meals: readonly Pick<CalendarMeal, "name">[]): string {
  const date = day === today ? t("calendar.todayIs", { day: formatDay(day, today) }) : formatDay(day, today);
  const planned = [...parties.map(({ name }) => `${t("calendar.party")} ${name}`), ...meals.map(({ name }) => name)];
  return `${date}: ${planned.length > 0 ? planned.join(", ") : t("calendar.nothingPlanned")}`;
}

/** How many days an arrow key goes in the month, or null for another key. */
export function arrowStep(key: string): number | null {
  return { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[key] ?? null;
}

/** The days "Move" offers: today and the 13 after it, without the day the meal is on. */
export function daysToChoose(today: string, current: string | null): { day: string; label: string }[] {
  return Array.from({ length: 14 }, (_, index) => addDays(today, index))
    .filter((day) => day !== current)
    .map((day) => ({ day, label: day === today ? t("kitchen.today") : `${weekday(day)} ${shortDate(day)}` }));
}

/** A typed date to move a meal to. More than a year away is a typing mistake, and the meal would be hard to find again. */
export function canMoveTo(day: string, today: string): boolean {
  return isDay(day) && day >= addDays(today, -366) && day <= addDays(today, 366);
}

/** The titles everyone can choose, in the order of a day. */
export const MEAL_TITLES = [t("title.breakfast"), t("title.lunch"), t("title.dinner"), t("title.snack"), t("title.dessert")];

/** More own titles than this would push the rest of the dialog off a phone. */
const OWN_TITLE_BUTTONS = 6;

/** The titles to choose from: the fixed ones and the first own ones used before as buttons, the rest to suggest while typing. */
export function titleChoices(used: readonly string[]): { buttons: string[]; rest: string[] } {
  const seen = new Set(MEAL_TITLES.map(matchKey));
  const own = used.filter((title) => {
    const key = matchKey(title);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return { buttons: [...MEAL_TITLES, ...own.slice(0, OWN_TITLE_BUTTONS)], rest: own.slice(OWN_TITLE_BUTTONS) };
}

/** Meals without a title first, then one group per title: the fixed ones in their order, then own ones by name. */
export function groupByTitle<T extends Pick<CalendarMeal, "title">>(meals: readonly T[]): { title: string | null; meals: T[] }[] {
  const fixed = MEAL_TITLES.map(matchKey);
  const groups = new Map<string, { title: string | null; meals: T[] }>();
  for (const meal of meals) {
    const key = meal.title === null ? "" : matchKey(meal.title);
    const group = groups.get(key);
    if (group) group.meals.push(meal);
    else groups.set(key, { title: MEAL_TITLES[fixed.indexOf(key)] ?? meal.title, meals: [meal] });
  }
  const place = (key: string) => (key === "" ? -1 : fixed.includes(key) ? fixed.indexOf(key) : fixed.length);
  return [...groups]
    .sort(([a, one], [b, other]) => place(a) - place(b) || (one.title ?? "").localeCompare(other.title ?? ""))
    .map(([, group]) => group);
}
