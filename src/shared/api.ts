// Response and request shapes shared by the Worker and the client.

import type { Course, Theme } from "./rules";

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

export interface MeResponse {
  me: PersonRef;
  /** Whether Google login is on here, and the connected address (null: not connected). */
  google: { available: boolean; email: string | null };
  upcoming: MyParty[];
  earlier: MyParty[];
  now: number;
}

/** `GET /api/login-options`: what the signed-out page can offer. */
export interface LoginOptionsResponse {
  google: boolean;
}

export interface ParticipantPartyResponse extends PartyView {
  me: PersonRef;
  /** True when I am the host (John), who may change anyone's shopping items. */
  meIsHost: boolean;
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
  createdAt: number;
}

export interface AdminPeopleResponse {
  people: AdminPerson[];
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

export type AdminPartyResponse = PartyView;

export interface AdminOpenAsMeResponse {
  path: string;
}
