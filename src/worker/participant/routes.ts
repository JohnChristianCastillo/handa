import { Hono, type Context } from "hono";
import type { MeResponse, Party, ParticipantPartyResponse } from "../../shared/api";
import {
  canAddIdea,
  canChangeIdea,
  canClaim,
  canUnclaim,
  canViewParty,
  isUpcoming,
  LIMITS,
  type Viewer,
} from "../../shared/rules";
import { apiError, readJson } from "../lib/http";
import { rateLimit } from "../lib/rateLimit";
import { emptyBody, ideaBody, ideaPatchBody, refusalResponse } from "../schemas";
import * as parties from "../store/parties";
import { participantAuth, type ParticipantVariables } from "./auth";

type ParticipantEnv = { Bindings: Env; Variables: ParticipantVariables };
type ParticipantContext = Context<ParticipantEnv>;

interface Loaded {
  party: Party;
  viewer: Viewer;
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
  const view = await parties.partyView(c.env, partyId, Date.now());
  if (!view) return apiError(c, 404, "not_found");
  return c.json<ParticipantPartyResponse>({ ...view, me: c.get("me") }, status);
}

/** Participant API, mounted at /api. Every route needs a login. */
export function participantRoutes() {
  const api = new Hono<ParticipantEnv>();

  // Scoped paths, so unknown /api paths still answer 404.
  api.use("/me", participantAuth);
  api.use("/parties/*", participantAuth);
  api.on(["POST", "PATCH", "PUT", "DELETE"], "/parties/*", rateLimit("WRITE_LIMIT"));

  api.get("/me", async (c) => {
    const me = c.get("me");
    const now = Date.now();
    const mine = await parties.myParties(c.env.DB, me.id);
    return c.json<MeResponse>({
      me,
      upcoming: mine.filter((party) => isUpcoming(party, now)),
      earlier: mine.filter((party) => !isUpcoming(party, now)).reverse(),
      now,
    });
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
    const me = c.get("me").id;
    const { name, course, note = null, claim } = body.data;
    await parties.addIdea(c.env.DB, loaded.party.id, { name, course, note }, me, claim ? me : null, now);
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
    if (!(await parties.deleteIdea(c.env.DB, ideaId, now, c.get("me").id))) {
      return apiError(c, 409, "taken");
    }
    return partyResponse(c, loaded.party.id);
  });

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

  return api;
}
