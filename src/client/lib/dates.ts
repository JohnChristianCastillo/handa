// Times are stored as UTC milliseconds and always shown in Europe/Brussels.

import { t } from "../i18n";

export const TIME_ZONE = "Europe/Brussels";

const dayFormat = new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: TIME_ZONE });
const dayYearFormat = new Intl.DateTimeFormat("en-GB", {
  weekday: "long",
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: TIME_ZONE,
});
const partsFormat = new Intl.DateTimeFormat("en-GB", {
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
  timeZone: TIME_ZONE,
});

/** The date ("2026-12-25") and time ("18:00") in Brussels. */
export function brusselsParts(ms: number): { date: string; time: string } {
  const parts: Record<string, string> = {};
  for (const part of partsFormat.formatToParts(new Date(ms))) parts[part.type] = part.value;
  return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` };
}

/** How far Brussels is ahead of UTC at this moment, in ms. */
function brusselsOffset(ms: number): number {
  const { date, time } = brusselsParts(ms);
  const [y = 0, mo = 1, d = 1] = date.split("-").map(Number);
  const [h = 0, mi = 0] = time.split(":").map(Number);
  return Date.UTC(y, mo - 1, d, h, mi) - Math.floor(ms / 60000) * 60000;
}

/** A Brussels date and time from form inputs as UTC ms, or null when either is not valid. */
export function fromBrussels(date: string, time: string): number | null {
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const clock = /^(\d{2}):(\d{2})$/.exec(time);
  if (!day || !clock) return null;
  const [y, mo, d] = day.slice(1).map(Number) as [number, number, number];
  const [h, mi] = clock.slice(1).map(Number) as [number, number];
  const asUtc = Date.UTC(y, mo - 1, d, h, mi);
  if (Number.isNaN(asUtc) || new Date(asUtc).getUTCDate() !== d || h > 23 || mi > 59) return null;
  // Guess with the offset at the UTC reading, then correct with the offset at the guess.
  const guess = asUtc - brusselsOffset(asUtc);
  return asUtc - brusselsOffset(guess);
}

/** "Friday 25 December at 18:00"; with the year when it is not the year of `now`. */
export function formatWhen(ms: number, now: number): string {
  const sameYear = brusselsParts(ms).date.slice(0, 4) === brusselsParts(now).date.slice(0, 4);
  const day = (sameYear ? dayFormat : dayYearFormat).format(new Date(ms)).replace(",", "");
  return t("when.at", { day, time: brusselsParts(ms).time });
}
