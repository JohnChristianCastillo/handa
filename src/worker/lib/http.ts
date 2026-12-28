import type { Context, MiddlewareHandler } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { z } from "zod";
import type { ApiError } from "../../shared/api";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export function apiError(c: Context, status: ContentfulStatusCode, error: string): Response {
  return c.json<ApiError>({ error }, status);
}

/** The routes that take a file upload instead of JSON: PUT of a dish photo or a recipe photo. */
const UPLOAD_PATH = /^\/api\/(?:parties\/[^/]+\/ideas|recipes)\/[^/]+\/photo$/;

function isUpload(method: string, path: string): boolean {
  return method === "PUT" && UPLOAD_PATH.test(path);
}

/**
 * CSRF guard for state-changing API calls, on top of SameSite=Lax cookies:
 * the Origin header must be this site and the body must be JSON (a plain HTML
 * form cannot send either). The photo upload sends multipart instead; it is a
 * PUT, which a plain form cannot send, and it needs the same Origin all the same.
 */
export const requireSameOriginJson: MiddlewareHandler = async (c, next) => {
  if (SAFE_METHODS.has(c.req.method)) {
    return next();
  }
  const origin = c.req.header("Origin");
  if (!origin || origin !== new URL(c.req.url).origin) {
    return apiError(c, 403, "bad_origin");
  }
  const contentType = c.req.header("Content-Type") ?? "";
  if (isUpload(c.req.method, c.req.path)) {
    if (!/^multipart\/form-data\s*;/i.test(contentType)) return apiError(c, 415, "multipart_required");
    return next();
  }
  if (!/^application\/json\s*(;|$)/i.test(contentType)) {
    return apiError(c, 415, "json_required");
  }
  return next();
};

/** API responses are personal; never let a shared cache keep them. Routes may set their own private policy. */
export const noStore: MiddlewareHandler = async (c, next) => {
  await next();
  if (!c.res.headers.has("Cache-Control")) {
    c.res.headers.set("Cache-Control", "no-store");
  }
};

type ParseResult<T> = { ok: true; data: T } | { ok: false; response: Response };

/** Reads the JSON body and validates it. On failure, returns a 400 response. */
export async function readJson<S extends z.ZodType>(c: Context, schema: S): Promise<ParseResult<z.infer<S>>> {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return { ok: false, response: apiError(c, 400, "invalid_json") };
  }
  const result = schema.safeParse(body);
  if (!result.success) {
    return { ok: false, response: apiError(c, 400, "invalid_input") };
  }
  return { ok: true, data: result.data };
}
