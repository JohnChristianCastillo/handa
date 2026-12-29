import { Hono, type Context } from "hono";
import type {
  AdminEmailsResponse,
  AdminInviteResponse,
  AdminLinkResponse,
  AdminMeResponse,
  AdminOpenAsMeResponse,
  AdminPartiesResponse,
  AdminPartyResponse,
  AdminPeopleResponse,
  AdminPerson,
  AdminPersonResponse,
  ApiError,
  Party,
} from "../../shared/api";
import {
  canAddIdea,
  canChangeIdea,
  canChangeItem,
  canChangeOrder,
  canChangePhotoAndRecipe,
  canClaim,
  canDropGetting,
  canUnclaim,
  canUseShopping,
  defaultLockAt,
  LIMITS,
  type Viewer,
} from "../../shared/rules";
import { emailStatuses } from "../addresses";
import { invitePlan, sendInvitations } from "../emails";
import { addressConfig } from "../lib/cloudflareAddresses";
import { apiError, readJson } from "../lib/http";
import { linkSecret } from "../lib/links";
import { landingPath, startLogin } from "../participant/auth";
import {
  adminIdeaBody,
  emptyBody,
  guestsBody,
  ideaPatchBody,
  inviteBody,
  orderBody,
  partyBody,
  partyPatchBody,
  peopleBody,
  recipeLimitBody,
  refusalResponse,
  renameBody,
  shoppingBody,
} from "../schemas";
import { unconfirmedPeople } from "../store/emails";
import { deleteKitchenAccess, kitchenSettings, setRecipeLimit, switchKitchenOff, switchKitchenOn } from "../store/kitchen";
import * as parties from "../store/parties";
import * as people from "../store/people";
import * as photos from "../store/photos";
import * as recipes from "../store/recipes";
import * as shopping from "../store/shopping";
import { adminAuth, type AccessKeys, type AdminVariables } from "./auth";

type AdminEnv = { Bindings: Env; Variables: AdminVariables };
type AdminContext = Context<AdminEnv>;

const ADMIN: Viewer = { kind: "admin" };

async function loadPerson(c: AdminContext): Promise<AdminPerson | Response> {
  return (await people.getPerson(c.env.PEOPLE, c.req.param("personId") ?? "")) ?? apiError(c, 404, "not_found");
}

async function loadParty(c: AdminContext): Promise<Party | Response> {
  return (await parties.getParty(c.env.DB, c.req.param("partyId") ?? "")) ?? apiError(c, 404, "not_found");
}

async function adminPartyView(env: Env, partyId: string): Promise<AdminPartyResponse | null> {
  const now = Date.now();
  const view = await parties.partyView(env, partyId, now);
  return view ? { ...view, emails: await invitePlan(env, view, now) } : null;
}

async function partyResponse(c: AdminContext, partyId: string, status: 200 | 201 = 200): Promise<Response> {
  const view = await adminPartyView(c.env, partyId);
  if (!view) return apiError(c, 404, "not_found");
  return c.json<AdminPartyResponse>(view, status);
}

/** Adds what this app's own database knows about people from the shared one. */
async function withSettings<T>(env: Env, found: Promise<T>): Promise<[T, (person: AdminPerson) => AdminPerson]> {
  const [result, kitchens, unconfirmed] = await Promise.all([found, kitchenSettings(env.DB), unconfirmedPeople(env.DB)]);
  return [result, (person) => ({ ...person, ...kitchens.get(person.id), emailsUnconfirmed: unconfirmed.has(person.id) })];
}

async function peopleResponse(env: Env): Promise<AdminPeopleResponse> {
  const [list, complete] = await withSettings(env, people.listPeople(env.PEOPLE));
  return { people: list.map(complete), checksEmails: addressConfig(env) !== null };
}

async function onePerson(env: Env, personId: string): Promise<AdminPerson | null> {
  const [person, complete] = await withSettings(env, people.getPerson(env.PEOPLE, personId));
  return person && complete(person);
}

function nameTaken(c: AdminContext, names: string[]): Response {
  return c.json<ApiError>({ error: "name_taken", names }, 409);
}

/** Two names that differ only in case, or null. */
function duplicateName(names: readonly string[]): string | null {
  const seen = new Set<string>();
  for (const name of names) {
    const key = name.toLowerCase();
    if (seen.has(key)) return name;
    seen.add(key);
  }
  return null;
}

/** Admin API, mounted at /api/admin. Every route sits behind the Access check. */
export function adminRoutes(accessKeys: AccessKeys) {
  const admin = new Hono<AdminEnv>();

  admin.use("*", adminAuth(accessKeys));

  admin.get("/me", (c) => c.json<AdminMeResponse>({ email: c.get("adminEmail") }));

  // ---------- people ----------

  admin.get("/people", async (c) => c.json<AdminPeopleResponse>(await peopleResponse(c.env)));

  admin.get("/people/emails", async (c) => c.json<AdminEmailsResponse>(await emailStatuses(c.env)));

  // Adds one or several people at once.
  admin.post("/people", async (c) => {
    const body = await readJson(c, peopleBody);
    if (!body.ok) return body.response;
    const names = body.data.names;
    const duplicate = duplicateName(names);
    if (duplicate) return nameTaken(c, [duplicate]);
    const taken = await people.takenNames(c.env.PEOPLE, names);
    if (taken.length > 0) return nameTaken(c, taken);
    await people.addPeople(c.env.PEOPLE, names, Date.now());
    return c.json<AdminPeopleResponse>(await peopleResponse(c.env), 201);
  });

  admin.patch("/people/:personId", async (c) => {
    const person = await loadPerson(c);
    if (person instanceof Response) return person;
    const body = await readJson(c, renameBody);
    if (!body.ok) return body.response;
    const taken = await people.takenNames(c.env.PEOPLE, [body.data.name], person.id);
    if (taken.length > 0) return nameTaken(c, taken);
    await people.renamePerson(c.env.PEOPLE, person.id, body.data.name);
    return personResponse(c, person.id);
  });

  // "This is me": the person "Open as me" logs in as.
  admin.post("/people/:personId/me", async (c) => {
    const person = await loadPerson(c);
    if (person instanceof Response) return person;
    const body = await readJson(c, emptyBody);
    if (!body.ok) return body.response;
    await people.setHost(c.env.PEOPLE, person.id);
    return c.json<AdminPeopleResponse>(await peopleResponse(c.env));
  });

  // Copies the current link: the same link every time. Someone who connected
  // Google has no link; "New link" disconnects Google first.
  admin.post("/people/:personId/link", async (c) => {
    const person = await loadPerson(c);
    if (person instanceof Response) return person;
    const body = await readJson(c, emptyBody);
    if (!body.ok) return body.response;
    const secret = linkSecret(c.env);
    if (!secret) return apiError(c, 503, "link_secret_missing");
    const token = await people.currentLinkToken(c.env.PEOPLE, secret, person);
    if (token === null) return apiError(c, 409, "google_connected");
    return linkResponse(c, person.id, token);
  });

  // A new link: the old link, a connected Google account and every login stop working.
  admin.post("/people/:personId/new-link", async (c) => {
    const person = await loadPerson(c);
    if (person instanceof Response) return person;
    const body = await readJson(c, emptyBody);
    if (!body.ok) return body.response;
    const secret = linkSecret(c.env);
    if (!secret) return apiError(c, 503, "link_secret_missing");
    const token = await people.newLinkToken(c.env.PEOPLE, secret, person, Date.now());
    return linkResponse(c, person.id, token);
  });

  admin.delete("/people/:personId", async (c) => {
    const person = await loadPerson(c);
    if (person instanceof Response) return person;
    const now = Date.now();
    // People first, then party data: the two databases share no transaction.
    await people.removePerson(c.env.PEOPLE, person.id, now);
    await deleteKitchenAccess(c.env.DB, person.id);
    await parties.untickFromUpcoming(c.env.DB, person.id, now);
    return c.body(null, 204);
  });

  // Kitchen on or off for one person. Off deletes nothing.
  admin.put("/people/:personId/kitchen", async (c) => {
    const person = await loadPerson(c);
    if (person instanceof Response) return person;
    const body = await readJson(c, emptyBody);
    if (!body.ok) return body.response;
    await switchKitchenOn(c.env.DB, person.id, Date.now());
    return personResponse(c, person.id);
  });

  admin.delete("/people/:personId/kitchen", async (c) => {
    const person = await loadPerson(c);
    if (person instanceof Response) return person;
    await switchKitchenOff(c.env.DB, person.id, Date.now());
    return personResponse(c, person.id);
  });

  // How many recipes this person may have. Apart from the switch, so setting a
  // limit never switches Kitchen on by accident.
  admin.put("/people/:personId/kitchen/limit", async (c) => {
    const person = await loadPerson(c);
    if (person instanceof Response) return person;
    const body = await readJson(c, recipeLimitBody);
    if (!body.ok) return body.response;
    if (!(await setRecipeLimit(c.env.DB, person.id, body.data.recipeLimit))) return apiError(c, 409, "kitchen_off");
    return personResponse(c, person.id);
  });

  // "Open as me": logs this browser in as the person marked "this is me".
  admin.post("/open-as-me", async (c) => {
    const body = await readJson(c, emptyBody);
    if (!body.ok) return body.response;
    const host = await people.getHost(c.env.PEOPLE);
    if (!host) return apiError(c, 409, "no_host");
    const now = Date.now();
    await startLogin(c, host.id, now);
    return c.json<AdminOpenAsMeResponse>({ path: await landingPath(c.env.DB, host.id, now) });
  });

  // ---------- parties ----------

  admin.get("/parties", async (c) => c.json<AdminPartiesResponse>({ parties: await parties.listParties(c.env.DB) }));

  admin.post("/parties", async (c) => {
    const body = await readJson(c, partyBody);
    if (!body.ok) return body.response;
    const { name, startsAt, theme = "everyday" } = body.data;
    const lockAt = body.data.lockAt ?? defaultLockAt(startsAt);
    if (lockAt > startsAt) return apiError(c, 400, "lock_after_start");
    const id = await parties.createParty(c.env.DB, { name, startsAt, lockAt, theme }, Date.now());
    return partyResponse(c, id, 201);
  });

  admin.get("/parties/:partyId", async (c) => {
    const party = await loadParty(c);
    if (party instanceof Response) return party;
    return partyResponse(c, party.id);
  });

  admin.patch("/parties/:partyId", async (c) => {
    const party = await loadParty(c);
    if (party instanceof Response) return party;
    const body = await readJson(c, partyPatchBody);
    if (!body.ok) return body.response;
    const startsAt = body.data.startsAt ?? party.startsAt;
    // Moving the start without a new lock keeps the lock as far before the start as it was.
    const lockAt = body.data.lockAt ?? party.lockAt + (startsAt - party.startsAt);
    if (lockAt > startsAt) return apiError(c, 400, "lock_after_start");
    await parties.updateParty(
      c.env.DB,
      party.id,
      { name: body.data.name ?? party.name, startsAt, lockAt, theme: body.data.theme ?? party.theme },
      Date.now(),
    );
    return partyResponse(c, party.id);
  });

  // Ticks exactly these people as guests.
  admin.put("/parties/:partyId/guests", async (c) => {
    const party = await loadParty(c);
    if (party instanceof Response) return party;
    const body = await readJson(c, guestsBody);
    if (!body.ok) return body.response;
    const personIds = [...new Set(body.data.personIds)];
    const live = await people.liveIds(c.env.PEOPLE, personIds);
    if (live.size !== personIds.length) return apiError(c, 400, "unknown_person");
    await parties.setGuests(c.env.DB, party.id, personIds, Date.now());
    return partyResponse(c, party.id);
  });

  // The invitation email, to the guests the admin saw on the button. Ticking a
  // guest never sends anything; only this does.
  admin.post("/parties/:partyId/emails/invite", async (c) => {
    const party = await loadParty(c);
    if (party instanceof Response) return party;
    const body = await readJson(c, inviteBody);
    if (!body.ok) return body.response;
    if (Date.now() >= party.startsAt) return apiError(c, 409, "party_started");
    const view = await parties.partyView(c.env, party.id, Date.now());
    if (!view) return apiError(c, 404, "not_found");
    const result = await sendInvitations(c.env, view, body.data.personIds, Date.now(), body.data.again ?? false);
    const after = await adminPartyView(c.env, party.id);
    if (!after) return apiError(c, 404, "not_found");
    return c.json<AdminInviteResponse>({ ...after, result });
  });

  // ---------- ideas and claims, for any guest ----------

  admin.post("/parties/:partyId/ideas", async (c) => {
    const party = await loadParty(c);
    if (party instanceof Response) return party;
    const body = await readJson(c, adminIdeaBody);
    if (!body.ok) return body.response;
    const now = Date.now();
    const refusal = canAddIdea(ADMIN, party, now);
    if (refusal) return refusalResponse(c, refusal);
    const { suggestedBy, claim, name, course, note = null } = body.data;
    if (!(await parties.isGuest(c.env.DB, party.id, suggestedBy))) return apiError(c, 400, "not_a_guest");
    if ((await parties.liveIdeaCount(c.env.DB, party.id)) >= LIMITS.ideasPerParty) return apiError(c, 409, "too_many_ideas");
    const ingredients = body.data.ingredients ?? [];
    if (ingredients.length > 0 && (await shopping.liveItemCount(c.env.DB, party.id)) + ingredients.length > LIMITS.itemsPerParty) {
      return apiError(c, 409, "too_many_items");
    }
    await parties.addIdea(c.env.DB, party.id, { name, course, note }, suggestedBy, claim ? suggestedBy : null, now, ingredients);
    return partyResponse(c, party.id, 201);
  });

  admin.patch("/parties/:partyId/ideas/:ideaId", async (c) => {
    const party = await loadParty(c);
    if (party instanceof Response) return party;
    const ideaId = c.req.param("ideaId");
    const idea = await parties.ideaFacts(c.env.DB, party.id, ideaId);
    if (!idea) return apiError(c, 404, "not_found");
    const body = await readJson(c, ideaPatchBody);
    if (!body.ok) return body.response;
    const now = Date.now();
    const refusal = canChangeIdea(ADMIN, party, idea, now);
    if (refusal) return refusalResponse(c, refusal);
    await parties.updateIdea(c.env.DB, ideaId, body.data, now, null);
    return partyResponse(c, party.id);
  });

  admin.put("/parties/:partyId/order", async (c) => {
    const party = await loadParty(c);
    if (party instanceof Response) return party;
    const body = await readJson(c, orderBody);
    if (!body.ok) return body.response;
    const refusal = canChangeOrder(ADMIN);
    if (refusal) return refusalResponse(c, refusal);
    if (!(await parties.reorderCourse(c.env.DB, party.id, body.data.course, body.data.ids))) {
      return apiError(c, 409, "order_changed");
    }
    return partyResponse(c, party.id);
  });

  admin.delete("/parties/:partyId/ideas/:ideaId", async (c) => {
    const party = await loadParty(c);
    if (party instanceof Response) return party;
    const ideaId = c.req.param("ideaId");
    const idea = await parties.ideaFacts(c.env.DB, party.id, ideaId);
    if (!idea) return apiError(c, 404, "not_found");
    const now = Date.now();
    const refusal = canChangeIdea(ADMIN, party, idea, now);
    if (refusal) return refusalResponse(c, refusal);
    const deleted = await parties.deleteIdea(c.env.DB, ideaId, now, null);
    await photos.deletePhotoFiles(c.env.PHOTOS, party.id, deleted?.photoId ?? null);
    return partyResponse(c, party.id);
  });

  admin.delete("/parties/:partyId/ideas/:ideaId/photo", async (c) => {
    const party = await loadParty(c);
    if (party instanceof Response) return party;
    const ideaId = c.req.param("ideaId");
    const idea = await parties.ideaFacts(c.env.DB, party.id, ideaId);
    if (!idea) return apiError(c, 404, "not_found");
    const refusal = canChangePhotoAndRecipe(ADMIN, idea);
    if (refusal) return refusalResponse(c, refusal);
    const replaced = await photos.setIdeaPhoto(c.env.DB, party.id, ideaId, null, Date.now());
    if (!replaced) return apiError(c, 404, "not_found");
    await photos.deletePhotoFiles(c.env.PHOTOS, party.id, replaced.previous);
    return partyResponse(c, party.id);
  });

  admin.delete("/parties/:partyId/ideas/:ideaId/recipe", async (c) => {
    const party = await loadParty(c);
    if (party instanceof Response) return party;
    const ideaId = c.req.param("ideaId");
    const idea = await parties.ideaFacts(c.env.DB, party.id, ideaId);
    if (!idea) return apiError(c, 404, "not_found");
    const refusal = canChangePhotoAndRecipe(ADMIN, idea);
    if (refusal) return refusalResponse(c, refusal);
    if (!(await recipes.deleteRecipe(c.env.DB, ideaId))) return apiError(c, 404, "not_found");
    return partyResponse(c, party.id);
  });

  admin.put("/parties/:partyId/ideas/:ideaId/cooks/:personId", async (c) => {
    const party = await loadParty(c);
    if (party instanceof Response) return party;
    const ideaId = c.req.param("ideaId");
    const personId = c.req.param("personId");
    if (!(await parties.ideaFacts(c.env.DB, party.id, ideaId))) return apiError(c, 404, "not_found");
    const body = await readJson(c, emptyBody);
    if (!body.ok) return body.response;
    const now = Date.now();
    const refusal = canClaim(ADMIN, party, now);
    if (refusal) return refusalResponse(c, refusal);
    if (!(await parties.isGuest(c.env.DB, party.id, personId))) return apiError(c, 400, "not_a_guest");
    await parties.claim(c.env.DB, ideaId, personId, now);
    return partyResponse(c, party.id);
  });

  admin.delete("/parties/:partyId/ideas/:ideaId/cooks/:personId", async (c) => {
    const party = await loadParty(c);
    if (party instanceof Response) return party;
    const ideaId = c.req.param("ideaId");
    if (!(await parties.ideaFacts(c.env.DB, party.id, ideaId))) return apiError(c, 404, "not_found");
    const now = Date.now();
    const refusal = canUnclaim(ADMIN, party, now);
    if (refusal) return refusalResponse(c, refusal);
    await parties.unclaim(c.env.DB, ideaId, c.req.param("personId"), now);
    return partyResponse(c, party.id);
  });

  // ---------- shopping list: John adds and marks as his host person ----------

  admin.post("/parties/:partyId/shopping", async (c) => {
    const party = await loadParty(c);
    if (party instanceof Response) return party;
    const body = await readJson(c, shoppingBody);
    if (!body.ok) return body.response;
    const now = Date.now();
    const refusal = canUseShopping(ADMIN, party, now);
    if (refusal) return refusalResponse(c, refusal);
    const host = await people.getHost(c.env.PEOPLE);
    if (!host) return apiError(c, 409, "no_host");
    const { name, amount = null, dishId = null } = body.data;
    const dishProblem = await shopping.dishProblem(c.env.DB, party.id, dishId);
    if (dishProblem) return apiError(c, 409, dishProblem);
    if ((await shopping.liveItemCount(c.env.DB, party.id)) >= LIMITS.itemsPerParty) return apiError(c, 409, "too_many_items");
    await shopping.addItem(c.env.DB, party.id, { name, amount, dishId }, host.id, now);
    return partyResponse(c, party.id, 201);
  });

  admin.delete("/parties/:partyId/shopping/:itemId", async (c) => {
    const party = await loadParty(c);
    if (party instanceof Response) return party;
    const itemId = c.req.param("itemId");
    const item = await shopping.itemFacts(c.env.DB, party.id, itemId);
    if (!item) return apiError(c, 404, "not_found");
    const now = Date.now();
    const refusal = canChangeItem(ADMIN, party, item, now);
    if (refusal) return refusalResponse(c, refusal);
    await shopping.deleteItem(c.env.DB, itemId, now);
    return partyResponse(c, party.id);
  });

  admin.put("/parties/:partyId/shopping/:itemId/bought", async (c) => {
    const party = await loadParty(c);
    if (party instanceof Response) return party;
    const itemId = c.req.param("itemId");
    if (!(await shopping.itemFacts(c.env.DB, party.id, itemId))) return apiError(c, 404, "not_found");
    const body = await readJson(c, emptyBody);
    if (!body.ok) return body.response;
    const now = Date.now();
    const refusal = canUseShopping(ADMIN, party, now);
    if (refusal) return refusalResponse(c, refusal);
    const host = await people.getHost(c.env.PEOPLE);
    if (!host) return apiError(c, 409, "no_host");
    await shopping.markBought(c.env.DB, itemId, host.id, now);
    return partyResponse(c, party.id);
  });

  admin.delete("/parties/:partyId/shopping/:itemId/bought", async (c) => {
    const party = await loadParty(c);
    if (party instanceof Response) return party;
    const itemId = c.req.param("itemId");
    if (!(await shopping.itemFacts(c.env.DB, party.id, itemId))) return apiError(c, 404, "not_found");
    const now = Date.now();
    const refusal = canUseShopping(ADMIN, party, now);
    if (refusal) return refusalResponse(c, refusal);
    await shopping.markNotBought(c.env.DB, itemId, now);
    return partyResponse(c, party.id);
  });

  admin.delete("/parties/:partyId/shopping/:itemId/getting", async (c) => {
    const party = await loadParty(c);
    if (party instanceof Response) return party;
    const itemId = c.req.param("itemId");
    const item = await shopping.itemFacts(c.env.DB, party.id, itemId);
    if (!item) return apiError(c, 404, "not_found");
    const now = Date.now();
    const refusal = canDropGetting(ADMIN, party, item, now);
    if (refusal) return refusalResponse(c, refusal);
    await shopping.clearGetting(c.env.DB, itemId, null, now);
    return partyResponse(c, party.id);
  });

  return admin;
}

async function personResponse(c: AdminContext, personId: string): Promise<Response> {
  const person = await onePerson(c.env, personId);
  return person ? c.json<AdminPersonResponse>({ person }) : apiError(c, 404, "not_found");
}

async function linkResponse(c: AdminContext, personId: string, token: string): Promise<Response> {
  const person = await onePerson(c.env, personId);
  if (!person) return apiError(c, 404, "not_found");
  return c.json<AdminLinkResponse>({ person, link: `${new URL(c.req.url).origin}/j/${token}` });
}
