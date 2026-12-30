// Request bodies, shared by the admin and participant APIs.

import type { Context } from "hono";
import { z } from "zod";
import type { ApiError } from "../shared/api";
import { SCALES } from "../shared/amounts";
import { isDay } from "../shared/dates";
import { normaliseRecipeBody } from "../shared/recipe";
import { COURSES, KITCHEN_THEMES, LIMITS, RECIPE_LEVELS, THEMES, type RecipeRefusal, type Refusal } from "../shared/rules";
import { apiError } from "./lib/http";

export const name = z.string().trim().min(1).max(LIMITS.name);
/** Empty text clears the note. */
const note = z
  .string()
  .trim()
  .max(LIMITS.note)
  .nullable()
  .transform((value) => (value ? value : null));
const course = z.enum(COURSES);
const time = z.number().int().min(0).max(8.64e15);

export const emptyBody = z.object({}).strict();

/** Empty text clears the amount. */
const amount = z
  .string()
  .trim()
  .max(LIMITS.amount)
  .nullable()
  .transform((value) => (value ? value : null));
/** Changing something that may hold a scaled amount, which has to stay as it is. */
const savedAmount = z
  .string()
  .trim()
  .max(LIMITS.scaledAmount)
  .nullable()
  .transform((value) => (value ? value : null));
const dishId = z.string().min(1).max(100).nullable();

/** The ingredients typed with a new idea. One invalid row refuses the whole idea. */
const ingredients = z
  .array(
    z
      .object({ name, amount: amount.optional(), have: z.boolean().optional() })
      .strict()
      .transform(({ name, amount = null, have = false }) => ({ name, amount, have })),
  )
  .max(LIMITS.ingredientsPerDish);

/** Several ingredients added to an existing dish at once, all or nothing. */
export const ingredientsBody = z.object({ items: ingredients.min(1) }).strict();

export const ideaBody = z
  .object({ name, course, note: note.optional(), claim: z.boolean().optional(), ingredients: ingredients.optional() })
  .strict();

export const ideaFromRecipeBody = z
  .object({ recipeId: z.string().min(1).max(100), scale: z.enum(SCALES), claim: z.boolean().optional() })
  .strict();

export const ideaPatchBody = z
  .object({ name: name.optional(), course: course.optional(), note: note.optional() })
  .strict()
  .refine((body) => Object.values(body).some((value) => value !== undefined));

/** A course and its dish ids in their new order. Duplicates are refused by the route. */
export const orderBody = z
  .object({ course, ids: z.array(z.string().min(1).max(100)).min(1).max(LIMITS.ideasPerParty) })
  .strict();

export const adminIdeaBody = ideaBody.extend({ suggestedBy: z.string().min(1) });

export const shoppingBody = z.object({ name, amount: amount.optional(), dishId: dishId.optional() }).strict();

export const shoppingPatchBody = z
  .object({ name: name.optional(), amount: savedAmount.optional(), dishId: dishId.optional() })
  .strict()
  .refine((body) => Object.values(body).some((value) => value !== undefined));

/** One write on several items at once: a merged row of the shopping list. */
export const shoppingManyBody = z
  .object({
    action: z.enum(["bought", "notBought", "getting", "drop"]),
    itemIds: z.array(z.string().min(1).max(100)).min(1).max(LIMITS.itemsPerParty),
  })
  .strict();

export const peopleBody = z.object({ names: z.array(name).min(1).max(LIMITS.peoplePerRequest) }).strict();

export const renameBody = z.object({ name }).strict();

export const partyBody = z
  .object({ name, startsAt: time, lockAt: time.optional(), theme: z.enum(THEMES).optional() })
  .strict();

export const partyPatchBody = z
  .object({ name: name.optional(), startsAt: time.optional(), lockAt: time.optional(), theme: z.enum(THEMES).optional() })
  .strict()
  .refine((body) => Object.values(body).some((value) => value !== undefined));

export const guestsBody = z.object({ personIds: z.array(z.string().min(1)).max(500) }).strict();

/**
 * A recipe: a link, typed text, or both; both empty removes it. The link is
 * still raw here: the route checks it, so a bad one gets its own error.
 */
export const recipeBody = z
  .object({
    url: z.string().max(LIMITS.recipeUrl).nullable().optional(),
    body: z.string().max(LIMITS.recipeBody).nullable().optional(),
  })
  .strict()
  .transform(({ url, body }) => ({ url: url?.trim() || null, body: body ? normaliseRecipeBody(body) : null }));

/** Raw link, checked by the route like the one above. */
const recipeUrl = z
  .string()
  .max(LIMITS.recipeUrl)
  .nullable()
  .transform((value) => value?.trim() || null);
const recipeText = z
  .string()
  .max(LIMITS.recipeBody)
  .nullable()
  .transform((value) => (value ? normaliseRecipeBody(value) : null));
const serves = z
  .string()
  .trim()
  .max(LIMITS.serves)
  .nullable()
  .transform((value) => (value ? value : null));

/** Who can read a recipe, chosen by its owner. */
export const recipeLevelBody = z.object({ with: z.enum(RECIPE_LEVELS) }).strict();

/** A new recipe of my own. */
export const ownRecipeBody = z
  .object({
    name,
    course,
    url: recipeUrl.optional(),
    body: recipeText.optional(),
    serves: serves.optional(),
    ingredients: z
      .array(z.object({ name, amount: amount.optional() }).strict())
      .max(LIMITS.ingredientsPerRecipe)
      .optional(),
  })
  .strict();

/**
 * Saving a recipe. `updatedAt` is the version the change started from.
 * `ingredients` is the whole list in its order: rows with an id are kept, rows
 * without one are new, and rows left out are removed.
 */
export const ownRecipePatchBody = z
  .object({
    updatedAt: time,
    name: name.optional(),
    course: course.optional(),
    url: recipeUrl.optional(),
    body: recipeText.optional(),
    serves: serves.optional(),
    ingredients: z
      .array(z.object({ id: z.string().min(1).max(100).optional(), name, amount: savedAmount.optional() }).strict())
      .max(LIMITS.ingredientsPerRecipe)
      .refine((rows) => {
        const ids = rows.flatMap((row) => row.id ?? []);
        return new Set(ids).size === ids.length;
      })
      .optional(),
  })
  .strict();

// ---------- kitchen ----------

const id = z.string().min(1).max(100);

const day = z.string().refine(isDay);

/** Empty text is no title. */
const mealTitle = z
  .string()
  .trim()
  .max(LIMITS.mealTitle)
  .nullable()
  .transform((value) => (value ? value : null));

const newMeal = { day, scale: z.enum(SCALES).default("1"), title: mealTitle.default(null) };

/** A recipe or only a name, never both. */
export const mealBody = z.union([z.object({ recipeId: id, ...newMeal }).strict(), z.object({ name, ...newMeal }).strict()]);

/** Null takes the day off. */
export const mealPatchBody = z
  .object({
    name: name.optional(),
    scale: z.enum(SCALES).optional(),
    day: day.nullable().optional(),
    title: mealTitle.optional(),
  })
  .strict()
  .refine((body) => Object.values(body).some((value) => value !== undefined));

export const kitchenItemBody = z.object({ name, amount: amount.optional() }).strict();

export const kitchenItemPatchBody = z
  .object({ name: name.optional(), amount: amount.optional() })
  .strict()
  .refine((body) => Object.values(body).some((value) => value !== undefined));

export const gotBody = z
  .object({
    marks: z
      .array(
        z.union([
          z.object({ mealId: id, ingredientId: id, got: z.boolean() }).strict(),
          z.object({ itemId: id, got: z.boolean() }).strict(),
        ]),
      )
      .max(LIMITS.marksPerRequest),
    /** Who ticked. Ticks may wait on a device where someone else logs in meanwhile. */
    personId: id.optional(),
  })
  .strict();

export const pantryBody = z.object({ name, atHome: z.boolean() }).strict();

/** Null goes back to the default. */
export const recipeLimitBody = z
  .object({ recipeLimit: z.number().int().min(1).max(LIMITS.recipesPerPersonMax).nullable() })
  .strict();

/**
 * The response for something the rules refuse. A party you are not invited to
 * does not exist, and neither does a recipe you may not read.
 * With getting: `names` says who is getting the item.
 */
export function refusalResponse(c: Context, refusal: Refusal | RecipeRefusal, names?: string[]): Response {
  if (refusal === "not_guest" || refusal === "not_readable") return apiError(c, 404, "not_found");
  if (refusal === "not_author" || refusal === "not_shared") return apiError(c, 403, refusal);
  if (names) return c.json<ApiError>({ error: refusal, names }, 409);
  return apiError(c, 409, refusal);
}

/** The people the admin saw on "Email 4 guests", or one person with "Send again". */
export const inviteBody = z.object({ personIds: z.array(z.string().min(1)).min(1).max(500), again: z.boolean().optional() }).strict();

export const kitchenThemeBody = z.object({ theme: z.enum(KITCHEN_THEMES) }).strict();

export const emailsBody = z.object({ on: z.boolean() }).strict();

export const emailOffBody = z.object({ token: z.string().min(1).max(200) }).strict();
