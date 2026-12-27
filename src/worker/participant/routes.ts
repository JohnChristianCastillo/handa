import { Hono, type Context } from "hono";
import type { LoginOptionsResponse, MeResponse,
  MyEmailStatus, Party, ParticipantPartyResponse, RecipeResponse, ShoppingResponse } from "../../shared/api";
import { normaliseRecipeUrl } from "../../shared/recipe";
import {
  canAddIdea,
  canChangeIdea,
  canChangeItem,
  canChangeOrder,
  canChangePhotoAndRecipe,
  canClaim,
  canDropGetting,
  canGetItem,
  canUnclaim,
  canUseShopping,
  canViewParty,
  isUpcoming,
  LIMITS,
  type Refusal,
  type ShoppingFacts,
  type Viewer,
} from "../../shared/rules";
import { apiError, readJson } from "../lib/http";
import { rateLimit } from "../lib/rateLimit";
import { emailOffBody, emailsBody, emptyBody, ideaBody, ideaPatchBody, ingredientsBody, orderBody, recipeBody, refusalResponse, shoppingBody, shoppingManyBody, shoppingPatchBody } from "../schemas";
import { addAddressLater, myEmailStatus } from "../addresses";
import * as emails from "../store/emails";
import * as parties from "../store/parties";
import * as people from "../store/people";
import * as photos from "../store/photos";
import * as recipes from "../store/recipes";
import * as shopping from "../store/shopping";
import { verifyEmailOffToken } from "../lib/emailToken";
import { googleConfig } from "../lib/google";
import { linkSecret } from "../lib/links";
import { logout, participantAuth, type ParticipantVariables } from "./auth";

type ParticipantEnv = { Bindings: Env; Variables: ParticipantVariables };
type ParticipantContext = Context<ParticipantEnv>;

interface Loaded {
  party: Party;
  viewer: Viewer;
}

/** True when the logged-in person is the host (John). */
async function meIsHost(c: ParticipantContext): Promise<boolean> {
  return (await people.getHost(c.env.PEOPLE))?.id === c.get("me").id;
}

/** The party from the URL, and who the logged-in person is in it. Not invited means 404. */
async function loadParty(c: ParticipantContext): Promise<Loaded | Response> {
  const party = await parties.getParty(c.env.DB, c.req.param("partyId") ?? "");
  const me = c.get("me");
  const viewer: Viewer =
    party && (await parties.isGuest(c.env.DB, party.id, me.id)) ? { kind: "guest", personId: me.id } : { kind: "outsider" };
  const refusal = canViewParty(viewer);
  if (!party || refusal) return apiError(c, 404, "not_found");
  return { party, viewer };
}

async function partyResponse(c: ParticipantContext, partyId: string, status: 200 | 201 = 200): Promise<Response> {
  const [view, isHost] = await Promise.all([parties.partyView(c.env, partyId, Date.now()), meIsHost(c)]);
  if (!view) return apiError(c, 404, "not_found");
  return c.json<ParticipantPartyResponse>({ ...view, me: c.get("me"), meIsHost: isHost }, status);
}

interface LoadedItem extends Loaded {
  itemId: string;
  item: ShoppingFacts;
}

/** The party and shopping item from the URL; the viewer knows whether they are the host. */
async function loadItem(c: ParticipantContext): Promise<LoadedItem | Response> {
  const loaded = await loadParty(c);
  if (loaded instanceof Response) return loaded;
  const itemId = c.req.param("itemId") ?? "";
  const item = await shopping.itemFacts(c.env.DB, loaded.party.id, itemId);
  if (!item) return apiError(c, 404, "not_found");
  return { ...loaded, viewer: await withHost(c, loaded.viewer), itemId, item };
}

async function withHost(c: ParticipantContext, viewer: Viewer): Promise<Viewer> {
  return viewer.kind === "guest" ? { ...viewer, isHost: await meIsHost(c) } : viewer;
}

/** The party and idea from the URL, if the logged-in person may change the idea's photo and recipe. */
async function loadChangeableIdea(c: ParticipantContext): Promise<{ party: Party; ideaId: string } | Response> {
  const loaded = await loadParty(c);
  if (loaded instanceof Response) return loaded;
  const ideaId = c.req.param("ideaId") ?? "";
  const idea = await parties.ideaFacts(c.env.DB, loaded.party.id, ideaId);
  if (!idea) return apiError(c, 404, "not_found");
  const refusal = canChangePhotoAndRecipe(await withHost(c, loaded.viewer), idea);
  if (refusal) return refusalResponse(c, refusal);
  return { party: loaded.party, ideaId };
}

/** Room for the multipart boundaries and headers around the two files. */
const UPLOAD_OVERHEAD_BYTES = 64 * 1024;

/**
 * The two JPEG files of a photo upload (`full` and `thumb`), checked for size
 * and, from their first bytes, for type.
 */
async function readPhotoUpload(c: ParticipantContext): Promise<{ full: Uint8Array; thumb: Uint8Array } | Response> {
  const declared = Number(c.req.header("Content-Length"));
  if (Number.isFinite(declared) && declared > LIMITS.photoBytes + LIMITS.thumbBytes + UPLOAD_OVERHEAD_BYTES) {
    return apiError(c, 413, "photo_too_large");
  }
  let form: FormData;
  try {
    form = await c.req.formData();
  } catch {
    return apiError(c, 400, "invalid_input");
  }
  const full = form.get("full");
  const thumb = form.get("thumb");
  if (!(full instanceof File) || !(thumb instanceof File) || full.size === 0 || thumb.size === 0) {
    return apiError(c, 400, "invalid_input");
  }
  if (full.size > LIMITS.photoBytes || thumb.size > LIMITS.thumbBytes) return apiError(c, 413, "photo_too_large");
  const files = { full: new Uint8Array(await full.arrayBuffer()), thumb: new Uint8Array(await thumb.arrayBuffer()) };
  if (!photos.isJpeg(files.full) || !photos.isJpeg(files.thumb)) return apiError(c, 415, "photo_type");
  return files;
}

/** Participant API, mounted at /api. Every route needs a login. */
export function participantRoutes() {
  const api = new Hono<ParticipantEnv>();

  // Scoped paths, so unknown /api paths still answer 404.
  // Open to everyone: the signed-out page asks whether to show the Google button.
  api.get("/login-options", (c) => c.json<LoginOptionsResponse>({ google: googleConfig(c.env) !== null }));

  // Logging out works with or without a valid login; the cookie goes either way.
  api.post("/logout", async (c) => {
    await logout(c, Date.now());
    return c.body(null, 204);
  });

  // "Stop these emails" page: the token from the email can only switch emails off.
  api.post("/email-off", rateLimit("JOIN_LIMIT"), async (c) => {
    const body = await readJson(c, emailOffBody);
    if (!body.ok) return body.response;
    const secret = linkSecret(c.env);
    const personId = secret ? await verifyEmailOffToken(secret, body.data.token) : null;
    if (!personId) return apiError(c, 400, "bad_email_token");
    await emails.setEmailsOn(c.env.DB, personId, false, Date.now());
    return c.body(null, 204);
  });

  api.use("/me", participantAuth);
  api.use("/me/*", participantAuth);
  api.use("/parties/*", participantAuth);
  api.on(["POST", "PATCH", "PUT", "DELETE"], "/parties/*", rateLimit("WRITE_LIMIT"));

  api.get("/me", async (c) => {
    const me = c.get("me");
    const now = Date.now();
    const mine = await parties.myParties(c.env.DB, me.id);
    return c.json<MeResponse>({
      me,
      google: { available: googleConfig(c.env) !== null, email: await people.googleEmailOf(c.env.PEOPLE, me.id) },
      emails: { on: !(await emails.emailsOff(c.env.DB, [me.id])).has(me.id) },
      upcoming: mine.filter((party) => isUpcoming(party, now)),
      earlier: mine.filter((party) => !isUpcoming(party, now)).reverse(),
      now,
    });
  });

  // Apart from /me, because it may have to ask Cloudflare.
  api.get("/me/email-status", async (c) => c.json<MyEmailStatus>(await myEmailStatus(c.env, c.get("me").id)));

  // The switch on "Your account".
  api.put("/me/emails", rateLimit("WRITE_LIMIT"), async (c) => {
    const body = await readJson(c, emailsBody);
    if (!body.ok) return body.response;
    await emails.setEmailsOn(c.env.DB, c.get("me").id, body.data.on, Date.now());
    if (body.data.on) addAddressLater(c, c.get("me").id);
    return c.json<{ on: boolean }>({ on: body.data.on });
  });

  api.get("/parties/:partyId", async (c) => {
    const loaded = await loadParty(c);
    if (loaded instanceof Response) return loaded;
    return partyResponse(c, loaded.party.id);
  });

  // Adds an idea; with `claim: true` I take it at the same time.
  api.post("/parties/:partyId/ideas", async (c) => {
    const loaded = await loadParty(c);
    if (loaded instanceof Response) return loaded;
    const body = await readJson(c, ideaBody);
    if (!body.ok) return body.response;
    const now = Date.now();
    const refusal = canAddIdea(loaded.viewer, loaded.party, now) ?? (body.data.claim ? canClaim(loaded.viewer, loaded.party, now) : null);
    if (refusal) return refusalResponse(c, refusal);
    if ((await parties.liveIdeaCount(c.env.DB, loaded.party.id)) >= LIMITS.ideasPerParty) {
      return apiError(c, 409, "too_many_ideas");
    }
    const ingredients = body.data.ingredients ?? [];
    if (ingredients.length > 0 && (await shopping.liveItemCount(c.env.DB, loaded.party.id)) + ingredients.length > LIMITS.itemsPerParty) {
      return apiError(c, 409, "too_many_items");
    }
    const me = c.get("me").id;
    const { name, course, note = null, claim } = body.data;
    await parties.addIdea(c.env.DB, loaded.party.id, { name, course, note }, me, claim ? me : null, now, ingredients);
    return partyResponse(c, loaded.party.id, 201);
  });

  api.patch("/parties/:partyId/ideas/:ideaId", async (c) => {
    const loaded = await loadParty(c);
    if (loaded instanceof Response) return loaded;
    const ideaId = c.req.param("ideaId");
    const idea = await parties.ideaFacts(c.env.DB, loaded.party.id, ideaId);
    if (!idea) return apiError(c, 404, "not_found");
    const body = await readJson(c, ideaPatchBody);
    if (!body.ok) return body.response;
    const now = Date.now();
    const refusal = canChangeIdea(loaded.viewer, loaded.party, idea, now);
    if (refusal) return refusalResponse(c, refusal);
    if (!(await parties.updateIdea(c.env.DB, ideaId, body.data, now, c.get("me").id))) {
      return apiError(c, 409, "taken");
    }
    return partyResponse(c, loaded.party.id);
  });

  api.delete("/parties/:partyId/ideas/:ideaId", async (c) => {
    const loaded = await loadParty(c);
    if (loaded instanceof Response) return loaded;
    const ideaId = c.req.param("ideaId");
    const idea = await parties.ideaFacts(c.env.DB, loaded.party.id, ideaId);
    if (!idea) return apiError(c, 404, "not_found");
    const now = Date.now();
    const refusal = canChangeIdea(loaded.viewer, loaded.party, idea, now);
    if (refusal) return refusalResponse(c, refusal);
    const deleted = await parties.deleteIdea(c.env.DB, ideaId, now, c.get("me").id);
    if (!deleted) return apiError(c, 409, "taken");
    await photos.deletePhotoFiles(c.env.PHOTOS, loaded.party.id, deleted.photoId);
    return partyResponse(c, loaded.party.id);
  });

  // The host's order of one course, for everyone. Allowed in every phase.
  api.put("/parties/:partyId/order", async (c) => {
    const loaded = await loadParty(c);
    if (loaded instanceof Response) return loaded;
    const body = await readJson(c, orderBody);
    if (!body.ok) return body.response;
    const refusal = canChangeOrder(await withHost(c, loaded.viewer));
    if (refusal) return refusalResponse(c, refusal);
    if (!(await parties.reorderCourse(c.env.DB, loaded.party.id, body.data.course, body.data.ids))) {
      return apiError(c, 409, "order_changed");
    }
    return partyResponse(c, loaded.party.id);
  });

  // ---------- dish photo ----------
  // No time limit, unlike everything else about a dish.

  // Multipart with `full` and `thumb`, both made in the browser. Store first,
  // then point the idea at the new id, then delete the old files.
  api.put("/parties/:partyId/ideas/:ideaId/photo", rateLimit("UPLOAD_LIMIT"), async (c) => {
    const loaded = await loadChangeableIdea(c);
    if (loaded instanceof Response) return loaded;
    const files = await readPhotoUpload(c);
    if (files instanceof Response) return files;
    const partyId = loaded.party.id;
    const photoId = await photos.storePhoto(c.env.PHOTOS, partyId, files.full, files.thumb);
    const replaced = await photos.setIdeaPhoto(c.env.DB, partyId, loaded.ideaId, photoId, Date.now());
    // Deleted meanwhile: the new files have nothing to belong to.
    await photos.deletePhotoFiles(c.env.PHOTOS, partyId, replaced ? replaced.previous : photoId);
    if (!replaced) return apiError(c, 404, "not_found");
    return partyResponse(c, partyId);
  });

  api.delete("/parties/:partyId/ideas/:ideaId/photo", async (c) => {
    const loaded = await loadChangeableIdea(c);
    if (loaded instanceof Response) return loaded;
    const replaced = await photos.setIdeaPhoto(c.env.DB, loaded.party.id, loaded.ideaId, null, Date.now());
    if (!replaced) return apiError(c, 404, "not_found");
    await photos.deletePhotoFiles(c.env.PHOTOS, loaded.party.id, replaced.previous);
    return partyResponse(c, loaded.party.id);
  });

  // ---------- recipe ----------
  // It belongs to the dish, so it comes along to later parties. Every guest
  // reads it; writing follows the photo rule, also without a time limit.

  api.get("/parties/:partyId/ideas/:ideaId/recipe", async (c) => {
    const loaded = await loadParty(c);
    if (loaded instanceof Response) return loaded;
    const ideaId = c.req.param("ideaId");
    if (!(await parties.ideaFacts(c.env.DB, loaded.party.id, ideaId))) return apiError(c, 404, "not_found");
    return c.json<RecipeResponse>({ recipe: await recipes.getRecipe(c.env.DB, ideaId) });
  });

  // Both parts empty removes the recipe.
  api.put("/parties/:partyId/ideas/:ideaId/recipe", async (c) => {
    const loaded = await loadChangeableIdea(c);
    if (loaded instanceof Response) return loaded;
    const body = await readJson(c, recipeBody);
    if (!body.ok) return body.response;
    const url = body.data.url === null ? null : normaliseRecipeUrl(body.data.url);
    if (body.data.url !== null && url === null) return apiError(c, 400, "recipe_url");
    const saved = await recipes.setRecipe(c.env.DB, loaded.ideaId, { url, body: body.data.body }, c.get("me").id, Date.now());
    if (!saved) return apiError(c, 404, "not_found");
    return partyResponse(c, loaded.party.id);
  });

  api.delete("/parties/:partyId/ideas/:ideaId/recipe", async (c) => {
    const loaded = await loadChangeableIdea(c);
    if (loaded instanceof Response) return loaded;
    if (!(await recipes.deleteRecipe(c.env.DB, loaded.ideaId))) return apiError(c, 404, "not_found");
    return partyResponse(c, loaded.party.id);
  });

  // Only for guests of the party, and only while a live dish of it uses the photo.
  const servePhoto = (size: photos.PhotoSize) => async (c: ParticipantContext) => {
    const loaded = await loadParty(c);
    if (loaded instanceof Response) return loaded;
    const photoId = c.req.param("photoId") ?? "";
    if (!(await photos.isLivePhoto(c.env.DB, loaded.party.id, photoId))) return apiError(c, 404, "not_found");
    const object = await c.env.PHOTOS.get(photos.photoKey(loaded.party.id, photoId, size));
    if (!object) return apiError(c, 404, "not_found");
    return c.body(object.body, 200, {
      "Content-Type": "image/jpeg",
      // A photo id never changes content: a new photo gets a new id.
      "Cache-Control": "private, max-age=604800, immutable",
      "X-Content-Type-Options": "nosniff",
      ETag: object.httpEtag,
    });
  };
  api.get("/parties/:partyId/photos/:photoId", servePhoto("full"));
  api.get("/parties/:partyId/photos/:photoId/thumb", servePhoto("thumb"));

  // "I'll make this". Taking it twice changes nothing.
  api.post("/parties/:partyId/ideas/:ideaId/claim", async (c) => {
    const loaded = await loadParty(c);
    if (loaded instanceof Response) return loaded;
    const ideaId = c.req.param("ideaId");
    if (!(await parties.ideaFacts(c.env.DB, loaded.party.id, ideaId))) return apiError(c, 404, "not_found");
    const body = await readJson(c, emptyBody);
    if (!body.ok) return body.response;
    const now = Date.now();
    const refusal = canClaim(loaded.viewer, loaded.party, now);
    if (refusal) return refusalResponse(c, refusal);
    await parties.claim(c.env.DB, ideaId, c.get("me").id, now);
    return partyResponse(c, loaded.party.id);
  });

  api.delete("/parties/:partyId/ideas/:ideaId/claim", async (c) => {
    const loaded = await loadParty(c);
    if (loaded instanceof Response) return loaded;
    const ideaId = c.req.param("ideaId");
    if (!(await parties.ideaFacts(c.env.DB, loaded.party.id, ideaId))) return apiError(c, 404, "not_found");
    const now = Date.now();
    const refusal = canUnclaim(loaded.viewer, loaded.party, now);
    if (refusal) return refusalResponse(c, refusal);
    await parties.unclaim(c.env.DB, ideaId, c.get("me").id, now);
    return partyResponse(c, loaded.party.id);
  });

  // ---------- shopping list ----------

  api.get("/parties/:partyId/shopping", async (c) => {
    const loaded = await loadParty(c);
    if (loaded instanceof Response) return loaded;
    const view = await parties.partyView(c.env, loaded.party.id, Date.now());
    if (!view) return apiError(c, 404, "not_found");
    return c.json<ShoppingResponse>({ items: view.shopping, now: view.now });
  });

  api.post("/parties/:partyId/shopping", async (c) => {
    const loaded = await loadParty(c);
    if (loaded instanceof Response) return loaded;
    const body = await readJson(c, shoppingBody);
    if (!body.ok) return body.response;
    const now = Date.now();
    const refusal = canUseShopping(loaded.viewer, loaded.party, now);
    if (refusal) return refusalResponse(c, refusal);
    const { name, amount = null, dishId = null } = body.data;
    const dishProblem = await shopping.dishProblem(c.env.DB, loaded.party.id, dishId);
    if (dishProblem) return apiError(c, 409, dishProblem);
    if ((await shopping.liveItemCount(c.env.DB, loaded.party.id)) >= LIMITS.itemsPerParty) {
      return apiError(c, 409, "too_many_items");
    }
    await shopping.addItem(c.env.DB, loaded.party.id, { name, amount, dishId }, c.get("me").id, now);
    return partyResponse(c, loaded.party.id, 201);
  });

  // A pasted list: several ingredients of one dish in one request, all or nothing,
  // with the rules and limits of adding them one by one.
  api.post("/parties/:partyId/ideas/:ideaId/ingredients", async (c) => {
    const loaded = await loadParty(c);
    if (loaded instanceof Response) return loaded;
    const body = await readJson(c, ingredientsBody);
    if (!body.ok) return body.response;
    const now = Date.now();
    const refusal = canUseShopping(loaded.viewer, loaded.party, now);
    if (refusal) return refusalResponse(c, refusal);
    const dishId = c.req.param("ideaId") ?? "";
    const items = body.data.items;
    const dishProblem = await shopping.dishProblem(c.env.DB, loaded.party.id, dishId, "", items.length);
    if (dishProblem === "not_found") return apiError(c, 404, "not_found");
    if (dishProblem) return apiError(c, 409, dishProblem);
    if ((await shopping.liveItemCount(c.env.DB, loaded.party.id)) + items.length > LIMITS.itemsPerParty) {
      return apiError(c, 409, "too_many_items");
    }
    await shopping.addIngredients(c.env.DB, loaded.party.id, dishId, items, c.get("me").id, now);
    return partyResponse(c, loaded.party.id, 201);
  });

  // A merged row: one write on several items, with the rules of single items.
  // All or nothing: one missing item or one refusal changes none of them.
  api.post("/parties/:partyId/shopping/many", async (c) => {
    const loaded = await loadParty(c);
    if (loaded instanceof Response) return loaded;
    const body = await readJson(c, shoppingManyBody);
    if (!body.ok) return body.response;
    const now = Date.now();
    const me = c.get("me").id;
    const viewer = await withHost(c, loaded.viewer);
    const { action } = body.data;
    const itemIds = [...new Set(body.data.itemIds)];
    const isHost = viewer.kind === "guest" && viewer.isHost === true;

    /** The first refusal among the items, with who is getting it when that is the reason. */
    const check = (facts: Map<string, ShoppingFacts>): { refusal: Refusal; gettingBy?: string | null } | null => {
      if (action === "bought" || action === "notBought") {
        const refusal = canUseShopping(viewer, loaded.party, now);
        return refusal ? { refusal } : null;
      }
      for (const item of facts.values()) {
        const refusal = action === "getting" ? canGetItem(viewer, loaded.party, item, now) : canDropGetting(viewer, loaded.party, item, now);
        if (refusal) return { refusal, gettingBy: item.gettingBy };
      }
      return null;
    };
    const refuse = async (found: { refusal: Refusal; gettingBy?: string | null }) => {
      if (found.refusal !== "getting" || !found.gettingBy) return refusalResponse(c, found.refusal);
      const names = await people.namesById(c.env.PEOPLE, [found.gettingBy]);
      return refusalResponse(c, found.refusal, [people.personRef(names, found.gettingBy).name]);
    };

    let facts = await shopping.itemsFacts(c.env.DB, loaded.party.id, itemIds);
    if (facts.size !== itemIds.length) return apiError(c, 404, "not_found");
    const refused = check(facts);
    if (refused) return refuse(refused);
    const onlyPerson = action === "drop" && !isHost ? me : null;
    if (!(await shopping.setMany(c.env.DB, loaded.party.id, itemIds, action, me, onlyPerson, now))) {
      // The list changed meanwhile: say what happened.
      facts = await shopping.itemsFacts(c.env.DB, loaded.party.id, itemIds);
      if (facts.size !== itemIds.length) return apiError(c, 404, "not_found");
      return refuse(check(facts) ?? { refusal: "getting", gettingBy: [...facts.values()].find((item) => item.gettingBy !== me)?.gettingBy });
    }
    return partyResponse(c, loaded.party.id);
  });

  api.patch("/parties/:partyId/shopping/:itemId", async (c) => {
    const loaded = await loadItem(c);
    if (loaded instanceof Response) return loaded;
    const body = await readJson(c, shoppingPatchBody);
    if (!body.ok) return body.response;
    const now = Date.now();
    const refusal = canChangeItem(loaded.viewer, loaded.party, loaded.item, now);
    if (refusal) return refusalResponse(c, refusal);
    const dishProblem = await shopping.dishProblem(c.env.DB, loaded.party.id, body.data.dishId ?? null, loaded.itemId);
    if (dishProblem) return apiError(c, 409, dishProblem);
    await shopping.updateItem(c.env.DB, loaded.itemId, body.data, now);
    return partyResponse(c, loaded.party.id);
  });

  api.delete("/parties/:partyId/shopping/:itemId", async (c) => {
    const loaded = await loadItem(c);
    if (loaded instanceof Response) return loaded;
    const now = Date.now();
    const refusal = canChangeItem(loaded.viewer, loaded.party, loaded.item, now);
    if (refusal) return refusalResponse(c, refusal);
    await shopping.deleteItem(c.env.DB, loaded.itemId, now);
    return partyResponse(c, loaded.party.id);
  });

  // "I'll get this". The first person has it; the second hears who.
  api.put("/parties/:partyId/shopping/:itemId/getting", async (c) => {
    const loaded = await loadItem(c);
    if (loaded instanceof Response) return loaded;
    const body = await readJson(c, emptyBody);
    if (!body.ok) return body.response;
    const now = Date.now();
    const me = c.get("me").id;
    let item: ShoppingFacts | null = loaded.item;
    let refusal = canGetItem(loaded.viewer, loaded.party, item, now);
    if (!refusal && !(await shopping.setGetting(c.env.DB, loaded.itemId, me, now))) {
      // Someone else was quicker: say what happened.
      item = await shopping.itemFacts(c.env.DB, loaded.party.id, loaded.itemId);
      if (!item) return apiError(c, 404, "not_found");
      refusal = canGetItem(loaded.viewer, loaded.party, item, now) ?? "getting";
    }
    if (refusal === "getting" && item.gettingBy) {
      const names = await people.namesById(c.env.PEOPLE, [item.gettingBy]);
      return refusalResponse(c, refusal, [people.personRef(names, item.gettingBy).name]);
    }
    if (refusal) return refusalResponse(c, refusal);
    return partyResponse(c, loaded.party.id);
  });

  // Taking it back; the host can clear anyone's.
  api.delete("/parties/:partyId/shopping/:itemId/getting", async (c) => {
    const loaded = await loadItem(c);
    if (loaded instanceof Response) return loaded;
    const now = Date.now();
    const refusal = canDropGetting(loaded.viewer, loaded.party, loaded.item, now);
    if (refusal) return refusalResponse(c, refusal);
    const isHost = loaded.viewer.kind === "guest" && loaded.viewer.isHost === true;
    await shopping.clearGetting(c.env.DB, loaded.itemId, isHost ? null : c.get("me").id, now);
    return partyResponse(c, loaded.party.id);
  });

  // Marking sets a state: bought twice stays bought by the first person.
  api.put("/parties/:partyId/shopping/:itemId/bought", async (c) => {
    const loaded = await loadItem(c);
    if (loaded instanceof Response) return loaded;
    const body = await readJson(c, emptyBody);
    if (!body.ok) return body.response;
    const now = Date.now();
    const refusal = canUseShopping(loaded.viewer, loaded.party, now);
    if (refusal) return refusalResponse(c, refusal);
    await shopping.markBought(c.env.DB, loaded.itemId, c.get("me").id, now);
    return partyResponse(c, loaded.party.id);
  });

  api.delete("/parties/:partyId/shopping/:itemId/bought", async (c) => {
    const loaded = await loadItem(c);
    if (loaded instanceof Response) return loaded;
    const now = Date.now();
    const refusal = canUseShopping(loaded.viewer, loaded.party, now);
    if (refusal) return refusalResponse(c, refusal);
    await shopping.markNotBought(c.env.DB, loaded.itemId, now);
    return partyResponse(c, loaded.party.id);
  });

  return api;
}
