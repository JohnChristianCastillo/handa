// Every time and permission rule of a party, in one place. The Worker uses
// these to decide; the UI uses the same functions to show or hide buttons.
// Pure functions only: no I/O, and "now" is always passed in.

export const COURSES = ["starter", "main", "side", "dessert", "drinks", "other"] as const;
export type Course = (typeof COURSES)[number];

export const THEMES = ["everyday", "stilllife", "laidtable", "traditional", "fiesta", "christmas", "newyear", "balloons", "cake", "flowers"] as const;
export type Theme = (typeof THEMES)[number];

/** The looks of the kitchen pages: each person picks their own. "everyday" is the standard look, as for a party. */
export const KITCHEN_THEMES = ["everyday", "classic", "rustic", "lola", "bistro", "recipebox"] as const;
export type KitchenTheme = (typeof KITCHEN_THEMES)[number];

export function toKitchenTheme(value: unknown): KitchenTheme {
  return KITCHEN_THEMES.find((theme) => theme === value) ?? "everyday";
}

export const LIMITS = {
  /** Names of people, parties and dishes. */
  name: 80,
  note: 300,
  /** Ideas in one party that are not deleted. */
  ideasPerParty: 100,
  /** People added in one request. */
  peoplePerRequest: 50,
  /** Amount of a shopping item, free text such as "500 g". */
  amount: 40,
  /** An amount that was scaled may be longer, such as "2x (1 cup + 2 tbsp)": cutting it would make it wrong. */
  scaledAmount: 50,
  /** Shopping items in one party that are not deleted. */
  itemsPerParty: 500,
  /** Ingredients of one dish: the live shopping items linked to it. */
  ingredientsPerDish: 40,
  /** Bytes of a dish photo's large version and its thumbnail (both JPEG, made in the browser). */
  photoBytes: 3 * 1024 * 1024,
  thumbBytes: 200 * 1024,
  /** Recipe of a dish: the link and the typed text. */
  recipeUrl: 2000,
  recipeBody: 10_000,
  /** Recipes one person may have, unless the admin set another number for them. */
  recipesPerPerson: 60,
  /** The highest number the admin can set. */
  recipesPerPersonMax: 500,
  ingredientsPerRecipe: 40,
  /** One kitchen: meals that are not done, from today on or without a day, and hand-added items. */
  mealsPerKitchen: 100,
  itemsPerKitchen: 300,
  /** The most days in one calendar request: enough for a month with its whole weeks. */
  calendarDays: 45,
  /** People who use one kitchen, its owner included. */
  peoplePerKitchen: 6,
  /** "Lunch", or a title someone typed. */
  mealTitle: 30,
  /** Ticks sent in one request. */
  marksPerRequest: 500,
  /** Changing the look of your kitchen, per person and hour. Not for an admin. */
  kitchenThemesPerHour: 10,
  /** "Serves", free text such as "4" or "6 to 8 people". */
  serves: 40,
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

/** A cookie the app can read: the id of who logged in on this device last. Not a login. */
export const PERSON_COOKIE = "handa_person";

/** A party stays upcoming this long after its start, so it stays on top during the party. */
export const UPCOMING_AFTER_START_MS = 12 * HOUR_MS;

/** Upcoming until 12 hours after the start. Read-only from the start all the same. */
export function isUpcoming(party: PartyTimes, now: number): boolean {
  return now < party.startsAt + UPCOMING_AFTER_START_MS;
}

export function defaultLockAt(startsAt: number): number {
  return startsAt - DEFAULT_LOCK_BEFORE_MS;
}

/**
 * Who is asking. The admin acts through the admin API only. `isHost`: the guest
 * is the person marked "this is me" (John).
 */
export type Viewer = { kind: "admin" } | { kind: "guest"; personId: string; isHost?: boolean } | { kind: "outsider" };

export interface IdeaFacts {
  suggestedBy: string;
  /** People with an open claim on the idea. */
  cookIds: readonly string[];
}

/**
 * Why something is not allowed, or null when it is.
 * not_guest: the party does not exist for this viewer.
 * ended: the party is no longer upcoming, so the shopping list is read-only.
 * getting: someone else is already getting this item.
 * bought: the item was already bought.
 */
export type Refusal = "not_guest" | "locked" | "started" | "not_author" | "taken" | "ended" | "getting" | "bought";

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

// ---------- dish photo and recipe ----------

/**
 * Adding, changing or removing a dish's photo or recipe: its author, its cooks,
 * the host and the admin. No time limit: neither changes anything about who
 * makes what, so they may come before the lock, during the party and long after it.
 */
export function canChangePhotoAndRecipe(viewer: Viewer, idea: IdeaFacts): Refusal | null {
  if (viewer.kind === "outsider") return "not_guest";
  if (viewer.kind === "admin" || viewer.isHost) return null;
  return isDishTeam(viewer, idea) ? null : "not_author";
}

// ---------- order ----------

/**
 * Changing the order of the dishes in a course: the host and the admin only,
 * so guests never undo each other's moves. Allowed in every phase, as it
 * changes nothing about who makes what.
 */
export function canChangeOrder(viewer: Viewer): Refusal | null {
  if (viewer.kind === "outsider") return "not_guest";
  return viewer.kind === "admin" || viewer.isHost ? null : "not_author";
}

// ---------- shopping list ----------
// The lock does not apply here: the list stays editable while the party is
// upcoming (until 12 hours after the start).

export interface ShoppingFacts {
  addedBy: string;
  gettingBy: string | null;
  boughtBy: string | null;
  /** The live dish the item is an ingredient of, if any. */
  dish?: IdeaFacts | null;
}

/** The author and the cooks of a dish: they look after its ingredients. */
export function isDishTeam(viewer: Viewer, idea: IdeaFacts): boolean {
  return viewer.kind === "guest" && (idea.suggestedBy === viewer.personId || idea.cookIds.includes(viewer.personId));
}

/** "Add ingredients" on a dish without any: for its author, its cooks and the host. */
export function offersIngredients(viewer: Viewer, party: PartyTimes, idea: IdeaFacts, now: number): boolean {
  if (canUseShopping(viewer, party, now) !== null || viewer.kind !== "guest") return false;
  return viewer.isHost === true || isDishTeam(viewer, idea);
}

/** Adding items and marking any item as bought or not bought. */
export function canUseShopping(viewer: Viewer, party: PartyTimes, now: number): Refusal | null {
  if (viewer.kind === "outsider") return "not_guest";
  if (viewer.kind === "admin") return null;
  return isUpcoming(party, now) ? null : "ended";
}

/** Editing or deleting an item: whoever added it, the host, and the author and cooks of its dish. */
export function canChangeItem(viewer: Viewer, party: PartyTimes, item: ShoppingFacts, now: number): Refusal | null {
  const refusal = canUseShopping(viewer, party, now);
  if (refusal || viewer.kind !== "guest") return refusal;
  if (viewer.isHost || item.addedBy === viewer.personId) return null;
  return item.dish && isDishTeam(viewer, item.dish) ? null : "not_author";
}

/** "I'll get this": one person per item, only while it is not bought. Saying it twice is fine. */
export function canGetItem(viewer: Viewer, party: PartyTimes, item: ShoppingFacts, now: number): Refusal | null {
  const refusal = canUseShopping(viewer, party, now);
  if (refusal) return refusal;
  if (viewer.kind !== "guest") return "not_guest";
  if (item.boughtBy) return "bought";
  if (item.gettingBy && item.gettingBy !== viewer.personId) return "getting";
  return null;
}

/** Taking "I'll get this" back: the person getting it, the host and the admin. */
export function canDropGetting(viewer: Viewer, party: PartyTimes, item: ShoppingFacts, now: number): Refusal | null {
  const refusal = canUseShopping(viewer, party, now);
  if (refusal || viewer.kind !== "guest") return refusal;
  return viewer.isHost || item.gettingBy === null || item.gettingBy === viewer.personId ? null : "not_author";
}

// ---------- a person's own recipes ----------

/** Who is asking about a recipe. Without Kitchen access, recipes do not exist. */
export interface RecipeViewer {
  personId: string;
  hasKitchen: boolean;
  /** Whether the viewer and the recipe's owner use the same kitchen. */
  sameKitchen: boolean;
}

/** Who can read a recipe, besides its owner: nobody, the people in the owner's kitchen, or everyone with Kitchen. */
export const RECIPE_LEVELS = ["me", "kitchen", "everyone"] as const;
export type RecipeLevel = (typeof RECIPE_LEVELS)[number];

export interface RecipeFacts {
  ownerId: string;
  /** An owner who lost Kitchen access takes their recipes out of everyone's sight. */
  ownerHasKitchen: boolean;
  sharedWith: RecipeLevel;
}

/**
 * not_readable: answered exactly like a recipe that does not exist.
 * not_shared: readable, but not shared with everyone, so only its owner may pass it on to a party.
 */
export type RecipeRefusal = "not_readable" | "not_author" | "not_shared";

/** The owner always; the others as the owner chose. The same rule in SQL is `readableBy` in store/sharing.ts. */
export function canReadRecipe(viewer: RecipeViewer, recipe: RecipeFacts): RecipeRefusal | null {
  if (!viewer.hasKitchen || !recipe.ownerHasKitchen) return "not_readable";
  if (recipe.ownerId === viewer.personId || recipe.sharedWith === "everyone") return null;
  return recipe.sharedWith === "kitchen" && viewer.sameKitchen ? null : "not_readable";
}

/**
 * Adding a copy to a party, where all its guests see it: the owner, or anyone
 * with Kitchen once it is shared with everyone. Using the same kitchen is not enough.
 */
export function canAddRecipeToParty(viewer: RecipeViewer, recipe: RecipeFacts): RecipeRefusal | null {
  return canReadRecipe(viewer, recipe) ?? (recipe.ownerId === viewer.personId || recipe.sharedWith === "everyone" ? null : "not_shared");
}

/** Changing, sharing or deleting a recipe, its photo included: only its owner. */
export function canChangeRecipe(viewer: RecipeViewer, recipe: RecipeFacts): RecipeRefusal | null {
  return canReadRecipe(viewer, recipe) ?? (recipe.ownerId === viewer.personId ? null : "not_author");
}
