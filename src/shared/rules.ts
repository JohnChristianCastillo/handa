// Every time and permission rule of a party, in one place. The Worker uses
// these to decide; the UI uses the same functions to show or hide buttons.
// Pure functions only: no I/O, and "now" is always passed in.

export const COURSES = ["starter", "main", "side", "dessert", "drinks", "other"] as const;
export type Course = (typeof COURSES)[number];

export const THEMES = ["everyday", "christmas"] as const;
export type Theme = (typeof THEMES)[number];

export const LIMITS = {
  /** Names of people, parties and dishes. */
  name: 80,
  note: 300,
  /** Ideas in one party that are not deleted. */
  ideasPerParty: 100,
  /** People added in one request. */
  peoplePerRequest: 50,
} as const;

const HOUR_MS = 60 * 60 * 1000;

/** The lock falls this long before the start unless John sets another time. */
export const DEFAULT_LOCK_BEFORE_MS = 36 * HOUR_MS;

/**
 * open: before the lock, everything allowed.
 * locked: between lock and start; ideas and taking still allowed, backing out
 * and changing ideas not.
 * over: after the start; read-only for participants.
 */
export type Phase = "open" | "locked" | "over";

export interface PartyTimes {
  startsAt: number;
  lockAt: number;
}

export function partyPhase(party: PartyTimes, now: number): Phase {
  if (now >= party.startsAt) return "over";
  if (now >= party.lockAt) return "locked";
  return "open";
}

/** A party stays upcoming this long after its start, so it stays on top during the party. */
export const UPCOMING_AFTER_START_MS = 12 * HOUR_MS;

/** Upcoming until 12 hours after the start. Read-only from the start all the same. */
export function isUpcoming(party: PartyTimes, now: number): boolean {
  return now < party.startsAt + UPCOMING_AFTER_START_MS;
}

export function defaultLockAt(startsAt: number): number {
  return startsAt - DEFAULT_LOCK_BEFORE_MS;
}

/** Who is asking. The admin acts through the admin API only. */
export type Viewer = { kind: "admin" } | { kind: "guest"; personId: string } | { kind: "outsider" };

export interface IdeaFacts {
  suggestedBy: string;
  /** People with an open claim on the idea. */
  cookIds: readonly string[];
}

/**
 * Why something is not allowed, or null when it is.
 * not_guest: the party does not exist for this viewer.
 */
export type Refusal = "not_guest" | "locked" | "started" | "not_author" | "taken";

function guestPhaseRefusal(viewer: Viewer, phase: Phase, allowed: readonly Phase[]): Refusal | null {
  if (viewer.kind === "outsider") return "not_guest";
  if (viewer.kind === "admin" || allowed.includes(phase)) return null;
  return phase === "over" ? "started" : "locked";
}

export function canViewParty(viewer: Viewer): Refusal | null {
  return viewer.kind === "outsider" ? "not_guest" : null;
}

/** Ideas can be added until the party starts. */
export function canAddIdea(viewer: Viewer, party: PartyTimes, now: number): Refusal | null {
  return guestPhaseRefusal(viewer, partyPhase(party, now), ["open", "locked"]);
}

/**
 * The author can edit or delete an idea until someone else has taken it or the
 * lock passes. The admin always can.
 */
export function canChangeIdea(viewer: Viewer, party: PartyTimes, idea: IdeaFacts, now: number): Refusal | null {
  const refusal = guestPhaseRefusal(viewer, partyPhase(party, now), ["open"]);
  if (refusal || viewer.kind !== "guest") return refusal;
  if (idea.suggestedBy !== viewer.personId) return "not_author";
  if (idea.cookIds.some((id) => id !== viewer.personId)) return "taken";
  return null;
}

/** Taking a dish, alone or together with others, is allowed until the start. */
export function canClaim(viewer: Viewer, party: PartyTimes, now: number): Refusal | null {
  return guestPhaseRefusal(viewer, partyPhase(party, now), ["open", "locked"]);
}

/** Backing out is allowed only before the lock. */
export function canUnclaim(viewer: Viewer, party: PartyTimes, now: number): Refusal | null {
  return guestPhaseRefusal(viewer, partyPhase(party, now), ["open"]);
}
