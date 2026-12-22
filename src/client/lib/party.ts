// What the party page derives from the data, as pure functions.

import type { Idea } from "../../shared/api";
import { COURSES, type Course } from "../../shared/rules";
import { joinList, t } from "../i18n";

/** Ideas per course, in the fixed course order. Every course is present, also when empty. */
export function ideasByCourse(ideas: readonly Idea[]): [Course, Idea[]][] {
  return COURSES.map((course) => [course, ideas.filter((idea) => idea.course === course)]);
}

/** The list with the item at `from` moved to `to`. */
export function moveItem<T>(list: readonly T[], from: number, to: number): T[] {
  const next = [...list];
  const [moved] = next.splice(from, 1);
  if (moved !== undefined) next.splice(to, 0, moved);
  return next;
}

/** All ideas, with those of one course in the given order (as the server will list them). */
export function withCourseOrder(ideas: readonly Idea[], course: Course, ordered: readonly Idea[]): Idea[] {
  return [...ideas.filter((idea) => idea.course !== course), ...ordered];
}

/**
 * The one "Still open" sentence: ideas without a cook, and courses without any
 * idea (except "other", which may stay empty).
 */
export function stillOpenSentence(ideas: readonly Idea[]): string {
  const parts: string[] = [];
  const needCook = ideas.filter((idea) => idea.cooks.length === 0).length;
  if (needCook === 1) parts.push(t("party.ideasOne"));
  if (needCook > 1) parts.push(t("party.ideasMany", { count: needCook }));
  const empty = COURSES.filter((course) => course !== "other" && !ideas.some((idea) => idea.course === course));
  if (empty.length > 0) {
    parts.push(t("party.noCourse", { courses: joinList(empty.map((course) => t(`courseGap.${course}`)), "or") }));
  }
  return parts.length === 0 ? t("party.allSet") : t("party.stillOpen", { parts: parts.join(", and ") });
}
