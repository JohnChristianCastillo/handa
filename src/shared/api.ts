// Response and request shapes shared by the Worker and the client.

import type { Course, Theme } from "./rules";

export interface ApiError {
  error: string;
  /** With name_taken: the names that already exist. */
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
  createdAt: number;
}

/** A whole party as its guests see it. `now` is the server time the rules were checked against. */
export interface PartyView {
  party: Party;
  guests: PersonRef[];
  ideas: Idea[];
  now: number;
}

// ---------- participant API ----------

export interface MyParty extends Party {
  /** Dishes I am making in this party. */
  myDishes: { id: string; name: string; course: Course }[];
}

export interface MeResponse {
  me: PersonRef;
  upcoming: MyParty[];
  earlier: MyParty[];
  now: number;
}

export interface ParticipantPartyResponse extends PartyView {
  me: PersonRef;
}

// ---------- admin API ----------

export interface AdminPerson {
  id: string;
  name: string;
  isHost: boolean;
  /** True once a link was copied for the current link version. */
  hasLink: boolean;
  linkVersion: number;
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
