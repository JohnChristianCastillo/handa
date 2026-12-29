// Response and request shapes shared by the Worker and the client.

import type { Scale } from "./amounts";
import type { Course, KitchenTheme, RecipeLevel, Theme } from "./rules";

export interface ApiError {
  error: string;
  /** With name_taken: the names that already exist. With getting: who is getting the item. */
  names?: string[];
}

export interface HealthResponse {
  ok: true;
}

export interface AdminMeResponse {
  email: string;
}

// ---------- shared pieces ----------

export interface PersonRef {
  id: string;
  name: string;
}

export interface Party {
  id: string;
  name: string;
  startsAt: number;
  lockAt: number;
  theme: Theme;
}

export interface Idea {
  id: string;
  name: string;
  course: Course;
  note: string | null;
  suggestedBy: PersonRef;
  /** Everyone who said "I'll make this", oldest first. */
  cooks: PersonRef[];
  /** The dish photo, served at /api/parties/:partyId/photos/:photoId (and /thumb), or null. */
  photoId: string | null;
  /** Whether the dish has a recipe. The recipe itself loads when it is opened. */
  hasRecipe: boolean;
  createdAt: number;
}

/** A dish's recipe: a link, typed text, or both. It belongs to the dish, so it follows it to later parties. */
export interface Recipe {
  /** Always http or https. */
  url: string | null;
  /** Plain text with line breaks. */
  body: string | null;
  updatedAt: number;
}

/** GET .../ideas/:ideaId/recipe. */
export interface RecipeResponse {
  recipe: Recipe | null;
}

/** One thing to buy on a party's shared shopping list. */
export interface ShoppingItem {
  id: string;
  name: string;
  /** Free text such as "500 g", or null. */
  amount: string | null;
  /** The dish it is for, while that dish exists. */
  dish: { id: string; name: string } | null;
  addedBy: PersonRef;
  /** Who said "I'll get this". Kept when the item is bought, so unmarking brings it back. */
  gettingBy: PersonRef | null;
  boughtBy: PersonRef | null;
  boughtAt: number | null;
  createdAt: number;
}

/** A whole party as its guests see it. `now` is the server time the rules were checked against. */
export interface PartyView {
  party: Party;
  guests: PersonRef[];
  ideas: Idea[];
  /** The shopping list, oldest first. */
  shopping: ShoppingItem[];
  now: number;
}

// ---------- participant API ----------

export interface MyParty extends Party {
  /** Dishes I am making in this party. */
  myDishes: { id: string; name: string; course: Course }[];
}

/** Who is logged in and which areas of Handa they have besides Parties, for the header of every page. */
export interface Visitor {
  me: PersonRef;
  /** Whether I have Kitchen: my own recipes. */
  kitchen: boolean;
  /** The look I picked for the kitchen pages. */
  kitchenTheme: KitchenTheme;
  /** Whether to show me the way to the admin pages, which check the admin login themselves. */
  isAdmin: boolean;
}

export interface MeResponse extends Visitor {
  /** Whether Google login is on here, and the connected address (null: not connected). */
  google: { available: boolean; email: string | null };
  /** Whether I get party emails (only sent when Google is connected). */
  emails: { on: boolean };
  upcoming: MyParty[];
  earlier: MyParty[];
  now: number;
}

/**
 * `GET /api/me/email-status`: whether my address can get emails yet.
 * waiting: Cloudflare sent the confirmation email; coming: it still has to;
 * null: nothing to say (emails off, not connected, or not known).
 */
export interface MyEmailStatus {
  status: "confirmed" | "waiting" | "coming" | null;
  email: string | null;
}

/** `GET /api/login-options`: what the signed-out page can offer. */
export interface LoginOptionsResponse {
  google: boolean;
}

export interface ParticipantPartyResponse extends PartyView, Visitor {
  /** True when I am the host (John), who may change anyone's shopping items. */
  meIsHost: boolean;
}

/** POST /api/parties/:partyId/ideas/from-recipe: a copy of my own or a shared recipe becomes a dish idea. */
export interface AddFromRecipeRequest {
  recipeId: string;
  scale: Scale;
  /** "I'm making this". */
  claim?: boolean;
}

export interface AddFromRecipeResponse extends ParticipantPartyResponse {
  /** The recipe has a photo, but copying it failed. The dish is there without it. */
  photoFailed: boolean;
}

/** POST /api/parties/:partyId/ideas/:ideaId/save: a copy of a dish becomes a private recipe of mine. */
export interface SaveDishResponse {
  recipeId: string;
  /** The dish has a photo, but copying it failed. The recipe is there without it. */
  photoFailed: boolean;
}

/** One write on several items at once (a merged row): POST /api/parties/:partyId/shopping/many. */
export type ShoppingManyAction = "bought" | "notBought" | "getting" | "drop";

export interface ShoppingManyRequest {
  action: ShoppingManyAction;
  itemIds: string[];
}

export interface ShoppingResponse {
  items: ShoppingItem[];
  now: number;
}

// ---------- own recipes ----------
// Only for people with Kitchen access; everyone else gets 404.

export interface RecipeIngredient {
  /** Stays the same for as long as the ingredient is in the recipe. */
  id: string;
  name: string;
  amount: string | null;
}

/** A recipe in the list: enough to find it, without its text. */
export interface OwnRecipeSummary {
  id: string;
  name: string;
  course: Course;
  owner: PersonRef;
  /** Who can read it besides its owner. */
  sharedWith: RecipeLevel;
  ingredientNames: string[];
  hasPhoto: boolean;
  /** Served at /api/recipes/:id/photos/:photoId (and /thumb), or null. */
  photoId: string | null;
  updatedAt: number;
}

export interface OwnRecipe {
  id: string;
  name: string;
  course: Course;
  owner: PersonRef;
  sharedWith: RecipeLevel;
  /** Always http or https. */
  url: string | null;
  /** Plain text with line breaks. */
  body: string | null;
  serves: string | null;
  ingredients: RecipeIngredient[];
  photoId: string | null;
  createdAt: number;
  /** Send it back when saving: a newer version answers 409 recipe_changed. */
  updatedAt: number;
}

/** How many recipes I have, and how many I may have. */
export interface RecipeRoom {
  count: number;
  limit: number;
}

/** GET /api/recipes: mine, and those shared with my kitchen or with everyone. */
export interface OwnRecipesResponse extends RecipeRoom, Visitor {
  recipes: OwnRecipeSummary[];
}

export interface OwnRecipeResponse extends RecipeRoom, Visitor {
  recipe: OwnRecipe;
}

/** GET /api/recipes/export: all my own recipes in full, and nobody else's. */
export interface OwnRecipesExportResponse {
  recipes: OwnRecipe[];
}

// ---------- kitchen ----------

/** An ingredient of a meal's recipe as it is now. The amount is the recipe's: the meal's scale is not in it yet. */
export interface MealIngredient extends RecipeIngredient {
  /** Who ticked it for this meal. Null: still to buy. */
  gotBy: PersonRef | null;
  gotAt: number | null;
}

export interface KitchenMeal {
  id: string;
  name: string;
  /**
   * Null for a meal without a recipe, and when I cannot read its recipe. It
   * still has its ingredients while the recipe's owner uses this kitchen.
   */
  recipeId: string | null;
  scale: Scale;
  /** "2026-12-25" in Brussels, or null: a ticked recipe without a day. */
  day: string | null;
  /** "Lunch", or null. */
  title: string | null;
  ingredients: MealIngredient[];
  addedBy: PersonRef;
  createdAt: number;
  updatedAt: number;
}

/** Something added to the kitchen's list by hand. */
export interface KitchenItem {
  id: string;
  name: string;
  amount: string | null;
  addedBy: PersonRef;
  gotBy: PersonRef | null;
  gotAt: number | null;
  createdAt: number;
}

/** GET /api/kitchen, and the answer to every write there. */
export interface KitchenResponse extends Visitor {
  /** Today in Brussels, as the server sees it. */
  today: string;
  /** Not done, and without a day or from today on. Those without a day first, then by day. */
  meals: KitchenMeal[];
  items: KitchenItem[];
  /** What is usually at home, as `matchKey` of the name. */
  pantry: string[];
  /** The only one who can invite and remove people. */
  ownerId: string;
  /** Who uses this kitchen, its owner first. */
  people: PersonRef[];
  /** Who wants to share their kitchen with me. */
  invitedBy: PersonRef[];
}

/** A meal as the week shows it. */
export interface CalendarMeal {
  id: string;
  name: string;
  /** "2026-12-25" in Brussels. */
  day: string;
  title: string | null;
  done: boolean;
}

/** A party I am a guest of. The others in my kitchen do not see it, unless they are guests too. */
export interface CalendarParty {
  id: string;
  name: string;
  theme: Theme;
  day: string;
  startsAt: number;
}

/** GET /api/kitchen/calendar?from=&to= */
export interface KitchenCalendarResponse {
  /** By day, then in the order they were added. */
  meals: CalendarMeal[];
  parties: CalendarParty[];
  /** Every title used in this kitchen, to suggest again. */
  titles: string[];
}

/** A meal to cook from. */
export interface DayMeal extends CalendarMeal {
  scale: Scale;
  /** Unscaled. Also there for a recipe that is only for someone else in this kitchen. */
  ingredients: RecipeIngredient[];
  /** The rest of the recipe, or null when there is none or I cannot read it. */
  recipe: Pick<OwnRecipe, "id" | "url" | "body" | "photoId"> | null;
}

/** GET /api/kitchen/days/:day */
export interface KitchenDayResponse {
  meals: DayMeal[];
  parties: CalendarParty[];
}

/** POST /api/kitchen/meals: a recipe or only a name, on a day. */
export type AddMealRequest = ({ recipeId: string } | { name: string }) & { day: string; scale?: Scale; title?: string | null };

/** GET /api/kitchen/sharing. Both lists are empty for someone who is not the owner. */
export interface KitchenSharingResponse {
  /** Invited, but no answer yet. */
  waiting: PersonRef[];
  /** Everyone else with a kitchen, by name. */
  others: PersonRef[];
}

/** One tick. It says how it should be, so sending it again changes nothing. */
export type KitchenMark = { mealId: string; ingredientId: string; got: boolean } | { itemId: string; got: boolean };

/** PUT /api/kitchen/got. `skipped`: marks for something that is no longer there. */
export interface KitchenGotResponse extends KitchenResponse {
  skipped: KitchenMark[];
}

// ---------- admin API ----------

export interface AdminPerson {
  id: string;
  name: string;
  isHost: boolean;
  /** True once a link was copied for the current link version. */
  hasLink: boolean;
  linkVersion: number;
  /** The connected Google account's email address; such a person has no personal link. */
  googleEmail: string | null;
  /** The last email to this person failed because Cloudflare has not confirmed the address yet. */
  emailsUnconfirmed: boolean;
  /** Whether this person has Kitchen. Their recipes are never part of an admin response. */
  kitchen: boolean;
  /** The recipe limit set for this person; null means the default. Kept while Kitchen is off. */
  recipeLimit: number | null;
  createdAt: number;
}

export interface AdminPeopleResponse {
  people: AdminPerson[];
  /** Whether Handa adds addresses to Cloudflare's list itself. Then `GET /api/admin/people/emails` says more about every connected person. */
  checksEmails: boolean;
}

export interface AdminEmailStatus {
  /** Can emails reach this person? */
  status: "on" | "waiting" | "off";
  /** Why adding the address to Cloudflare's list failed, with Cloudflare's error number. */
  problem: { reason: "limit" | "no_access" | "refused" | "unavailable"; code: number | null } | null;
}

/** Apart from the people, because it may have to wait for Cloudflare. */
export interface AdminEmailsResponse {
  /** By person id: connected people whose status is known. For the others `emailsUnconfirmed` says what is known. */
  statuses: Record<string, AdminEmailStatus>;
  /** How reading Cloudflare's list went. Null when Handa does not add addresses itself, or nobody is connected. */
  emailCheck: "ok" | "no_access" | "unavailable" | null;
}

export interface AdminPersonResponse {
  person: AdminPerson;
}

export interface AdminLinkResponse {
  person: AdminPerson;
  link: string;
}

export interface AdminPartySummary extends Party {
  guestCount: number;
  ideaCount: number;
}

export interface AdminPartiesResponse {
  parties: AdminPartySummary[];
}

/** Who the invitation email can go to, per guest. Only on the admin page. */
export interface AdminPartyEmails {
  /** Connected, emails on, not invited to this party yet (also those whose last try was refused before sending). */
  toInvite: PersonRef[];
  invited: PersonRef[];
  /** The last try ended in an unknown error: it may have gone out. Only "Send again" tries it again. */
  mayNotHaveArrived: PersonRef[];
  /** Part of toInvite: the last try failed because Cloudflare has not confirmed the address. */
  notConfirmed: PersonRef[];
  /** Skipped: not invited yet, and Cloudflare's list says the address is not confirmed. */
  waiting: PersonRef[];
  notConnected: PersonRef[];
  emailsOff: PersonRef[];
  /** False once the party has started: no invitations then. */
  canInvite: boolean;
}

export interface AdminPartyResponse extends PartyView {
  emails: AdminPartyEmails;
}

/** `POST /api/admin/parties/:partyId/emails/invite`: the party again, and how sending went. */
export interface AdminInviteResponse extends AdminPartyResponse {
  result: { sent: PersonRef[]; notConfirmed: PersonRef[]; failed: PersonRef[]; mayNotHaveArrived: PersonRef[] };
}

/** `POST /api/email-off`: the "Stop these emails" page. */
export interface EmailOffRequest {
  token: string;
}

export interface AdminOpenAsMeResponse {
  path: string;
}
