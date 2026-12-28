import { Hono, type Context, type MiddlewareHandler } from "hono";
import type { KitchenGotResponse, KitchenResponse } from "../../shared/api";
import { brusselsParts } from "../../shared/dates";
import { matchKey } from "../../shared/names";
import { apiError, readJson } from "../lib/http";
import { rateLimit } from "../lib/rateLimit";
import { emptyBody, gotBody, kitchenItemBody, kitchenItemPatchBody, mealPatchBody, pantryBody } from "../schemas";
import * as meals from "../store/meals";
import { kitchenAuth, participantAuth, type ParticipantVariables } from "./auth";
import { visitorOf } from "./visitor";

type KitchenEnv = { Bindings: Env; Variables: ParticipantVariables & { kitchenId: string } };
type KitchenContext = Context<KitchenEnv>;

/** Sets the kitchen the logged-in person uses. No route takes a kitchen id from the request. */
const findKitchen: MiddlewareHandler<KitchenEnv> = async (c, next) => {
  c.set("kitchenId", await meals.kitchenOf(c.env.DB, c.get("me").id, Date.now()));
  return next();
};

function today(now: number): string {
  return brusselsParts(now).date;
}

async function viewOf(c: KitchenContext): Promise<KitchenResponse> {
  const [visitor, view] = await Promise.all([
    visitorOf(c.env, c.get("me")),
    meals.kitchenView(c.env, c.get("kitchenId"), today(Date.now())),
  ]);
  return { ...visitor, ...view };
}

async function kitchenResponse(c: KitchenContext, status: 200 | 201 = 200): Promise<Response> {
  return c.json<KitchenResponse>(await viewOf(c), status);
}

/** The shopping list and the meals of the kitchen I use, mounted at /api/kitchen. */
export function kitchenRoutes() {
  const api = new Hono<KitchenEnv>();

  api.use("*", participantAuth, kitchenAuth, findKitchen);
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

  // ---------- meals ----------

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
    const skipped = await meals.setGot(c.env.DB, c.get("kitchenId"), body.data.marks, c.get("me").id, Date.now());
    return c.json<KitchenGotResponse>({ ...(await viewOf(c)), skipped });
  });

  api.put("/pantry", async (c) => {
    const body = await readJson(c, pantryBody);
    if (!body.ok) return body.response;
    await meals.setAtHome(c.env.DB, c.get("kitchenId"), matchKey(body.data.name), body.data.atHome);
    return kitchenResponse(c);
  });

  return api;
}
