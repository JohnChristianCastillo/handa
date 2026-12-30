import { Hono, type Context, type MiddlewareHandler } from "hono";
import type { KitchenCalendarResponse, KitchenDayResponse, KitchenGotResponse, KitchenResponse, KitchenSharingResponse } from "../../shared/api";
import { addDays, brusselsParts, isDay } from "../../shared/dates";
import { matchKey } from "../../shared/names";
import { LIMITS } from "../../shared/rules";
import { apiError, readJson } from "../lib/http";
import { rateLimit } from "../lib/rateLimit";
import { emptyBody, gotBody, kitchenItemBody, kitchenItemPatchBody, mealBody, mealPatchBody, pantryBody } from "../schemas";
import * as meals from "../store/meals";
import { partiesOnDays } from "../store/parties";
import { namesById, personRef } from "../store/people";
import * as sharing from "../store/sharing";
import { participantAuth, type ParticipantVariables } from "./auth";
import { visitorOf } from "./visitor";

type KitchenEnv = { Bindings: Env; Variables: ParticipantVariables & { kitchenId: string } };
type KitchenContext = Context<KitchenEnv>;

/**
 * After participantAuth: sets the kitchen the logged-in person uses. No route takes
 * a kitchen id from the request. Without Kitchen access these routes do not exist.
 */
const findKitchen: MiddlewareHandler<KitchenEnv> = async (c, next) => {
  const kitchenId = await meals.kitchenOf(c.env.DB, c.get("me").id, Date.now());
  if (!kitchenId) return apiError(c, 404, "not_found");
  c.set("kitchenId", kitchenId);
  return next();
};

function today(now: number): string {
  return brusselsParts(now).date;
}

async function viewOf(c: KitchenContext): Promise<KitchenResponse> {
  const [visitor, view] = await Promise.all([
    visitorOf(c.env, c.get("me")),
    meals.kitchenView(c.env, c.get("kitchenId"), c.get("me").id, today(Date.now())),
  ]);
  return { ...visitor, ...view };
}

async function kitchenResponse(c: KitchenContext, status: 200 | 201 = 200): Promise<Response> {
  return c.json<KitchenResponse>(await viewOf(c), status);
}

/** After joining or leaving: the kitchen I use now. */
async function newKitchenResponse(c: KitchenContext): Promise<Response> {
  const kitchenId = await meals.kitchenOf(c.env.DB, c.get("me").id, Date.now());
  if (!kitchenId) return apiError(c, 404, "not_found");
  c.set("kitchenId", kitchenId);
  return kitchenResponse(c);
}

/** The shopping list and the meals of the kitchen I use, mounted at /api/kitchen. */
export function kitchenRoutes() {
  const api = new Hono<KitchenEnv>();

  api.use("*", participantAuth, findKitchen);
  api.on(["POST", "PATCH", "PUT", "DELETE"], "*", rateLimit("WRITE_LIMIT"));

  api.get("/", (c) => kitchenResponse(c));

  // ---------- recipes on the list ----------

  api.put("/recipes/:recipeId", async (c) => {
    const body = await readJson(c, emptyBody);
    if (!body.ok) return body.response;
    const now = Date.now();
    const problem = await meals.tickRecipe(c.env.DB, c.get("kitchenId"), c.req.param("recipeId"), c.get("me").id, today(now), now);
    return problem ? apiError(c, problem === "not_found" ? 404 : 409, problem) : kitchenResponse(c);
  });

  api.delete("/recipes/:recipeId", async (c) => {
    await meals.untickRecipe(c.env.DB, c.get("kitchenId"), c.req.param("recipeId"), Date.now());
    return kitchenResponse(c);
  });

  // ---------- the calendar ----------

  api.get("/calendar", async (c) => {
    const { from = "", to = "" } = c.req.query();
    if (!isDay(from) || !isDay(to) || to < from || to > addDays(from, LIMITS.calendarDays - 1)) return apiError(c, 400, "invalid_input");
    const [planned, parties] = await Promise.all([
      meals.calendarMeals(c.env.DB, c.get("kitchenId"), from, to),
      partiesOnDays(c.env.DB, c.get("me").id, from, to),
    ]);
    return c.json<KitchenCalendarResponse>({ ...planned, parties });
  });

  api.get("/days/:day", async (c) => {
    const day = c.req.param("day");
    if (!isDay(day)) return apiError(c, 400, "invalid_input");
    const [planned, parties] = await Promise.all([
      meals.dayMeals(c.env.DB, c.get("kitchenId"), c.get("me").id, day),
      partiesOnDays(c.env.DB, c.get("me").id, day, day),
    ]);
    return c.json<KitchenDayResponse>({ meals: planned, parties });
  });

  // ---------- meals ----------

  api.post("/meals", async (c) => {
    const body = await readJson(c, mealBody);
    if (!body.ok) return body.response;
    const now = Date.now();
    const problem = await meals.addMeal(c.env.DB, c.get("kitchenId"), body.data, c.get("me").id, today(now), now);
    return problem ? apiError(c, problem === "not_found" ? 404 : 409, problem) : kitchenResponse(c, 201);
  });

  api.patch("/meals/:mealId", async (c) => {
    const body = await readJson(c, mealPatchBody);
    if (!body.ok) return body.response;
    const now = Date.now();
    const problem = await meals.updateMeal(c.env.DB, c.get("kitchenId"), c.req.param("mealId"), body.data, today(now), now);
    return problem ? apiError(c, problem === "not_found" ? 404 : 409, problem) : kitchenResponse(c);
  });

  api.delete("/meals/:mealId", async (c) => {
    const deleted = await meals.deleteMeal(c.env.DB, c.get("kitchenId"), c.req.param("mealId"), Date.now());
    return deleted ? kitchenResponse(c) : apiError(c, 404, "not_found");
  });

  api.put("/meals/:mealId/done", async (c) => {
    const body = await readJson(c, emptyBody);
    if (!body.ok) return body.response;
    const now = Date.now();
    const done = await meals.finishMeal(c.env.DB, c.get("kitchenId"), c.req.param("mealId"), today(now), now);
    return done ? kitchenResponse(c) : apiError(c, 404, "not_found");
  });

  // ---------- hand-added items ----------

  api.post("/items", async (c) => {
    const body = await readJson(c, kitchenItemBody);
    if (!body.ok) return body.response;
    const { name, amount = null } = body.data;
    const added = await meals.addKitchenItem(c.env.DB, c.get("kitchenId"), { name, amount }, c.get("me").id, Date.now());
    return added ? kitchenResponse(c, 201) : apiError(c, 409, "too_many_items");
  });

  // "Clear what you have". Before /items/:itemId, or "got" would be read as an id.
  api.delete("/items/got", async (c) => {
    await meals.clearGotItems(c.env.DB, c.get("kitchenId"), Date.now());
    return kitchenResponse(c);
  });

  api.patch("/items/:itemId", async (c) => {
    const body = await readJson(c, kitchenItemPatchBody);
    if (!body.ok) return body.response;
    const saved = await meals.updateKitchenItem(c.env.DB, c.get("kitchenId"), c.req.param("itemId"), body.data, Date.now());
    return saved ? kitchenResponse(c) : apiError(c, 404, "not_found");
  });

  api.delete("/items/:itemId", async (c) => {
    const deleted = await meals.deleteKitchenItem(c.env.DB, c.get("kitchenId"), c.req.param("itemId"), Date.now());
    return deleted ? kitchenResponse(c) : apiError(c, 404, "not_found");
  });

  // ---------- ticks and what is usually at home ----------

  api.put("/got", async (c) => {
    const body = await readJson(c, gotBody);
    if (!body.ok) return body.response;
    const { personId } = body.data;
    if (personId !== undefined && personId !== c.get("me").id) return apiError(c, 409, "other_person");
    const skipped = await meals.setGot(c.env.DB, c.get("kitchenId"), body.data.marks, c.get("me").id, Date.now());
    return c.json<KitchenGotResponse>({ ...(await viewOf(c)), skipped });
  });

  api.put("/pantry", async (c) => {
    const body = await readJson(c, pantryBody);
    if (!body.ok) return body.response;
    await meals.setAtHome(c.env.DB, c.get("kitchenId"), matchKey(body.data.name), body.data.atHome);
    return kitchenResponse(c);
  });

  // ---------- sharing ----------
  // An invitation is named by the person on its other side, never by a kitchen id.

  api.get("/sharing", async (c) => {
    const { waiting, others } = await sharing.invitable(c.env.DB, c.get("me").id, c.get("kitchenId"));
    const names = await namesById(c.env.PEOPLE, [...waiting, ...others]);
    const refs = (ids: string[]) => ids.map((id) => personRef(names, id));
    return c.json<KitchenSharingResponse>({
      waiting: refs(waiting),
      others: refs(others).sort((a, b) => a.name.localeCompare(b.name)),
    });
  });

  api.put("/sharing/invites/:personId", async (c) => {
    const body = await readJson(c, emptyBody);
    if (!body.ok) return body.response;
    const problem = await sharing.invite(c.env.DB, c.get("me").id, c.req.param("personId"), Date.now());
    return problem ? apiError(c, problem === "not_found" ? 404 : 409, problem) : kitchenResponse(c);
  });

  api.delete("/sharing/invites/:personId", async (c) => {
    await sharing.deleteInvite(c.env.DB, c.get("me").id, c.req.param("personId"));
    return kitchenResponse(c);
  });

  // Mine to answer, by who invited me.
  api.put("/sharing/invited-by/:personId", async (c) => {
    const body = await readJson(c, emptyBody);
    if (!body.ok) return body.response;
    const problem = await sharing.join(c.env.DB, c.get("me").id, c.req.param("personId"), Date.now());
    return problem ? apiError(c, problem === "not_found" ? 404 : 409, problem) : newKitchenResponse(c);
  });

  api.delete("/sharing/invited-by/:personId", async (c) => {
    await sharing.deleteInvite(c.env.DB, c.req.param("personId"), c.get("me").id);
    return kitchenResponse(c);
  });

  // The owner removes someone, or I leave.
  api.delete("/sharing/people/:personId", async (c) => {
    const ended = await sharing.endMembership(c.env.DB, c.get("me").id, c.req.param("personId"));
    return ended ? newKitchenResponse(c) : apiError(c, 404, "not_found");
  });

  return api;
}
