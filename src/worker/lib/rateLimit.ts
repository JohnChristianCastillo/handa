import type { Context, MiddlewareHandler } from "hono";
import { apiError } from "./http";

/** The rate limit bindings in wrangler.jsonc. Limits are per client IP and minute. */
export type RateLimitName = "JOIN_LIMIT" | "WRITE_LIMIT" | "UPLOAD_LIMIT";

/**
 * Whether this request is over the given limit. Cloudflare sets
 * CF-Connecting-IP on every request it forwards (clients cannot set it), so a
 * request without one comes from local tooling and is not limited.
 */
export async function isRateLimited<E extends { Bindings: Env }>(c: Context<E>, name: RateLimitName): Promise<boolean> {
  const ip = c.req.header("CF-Connecting-IP");
  if (!ip) return false;
  const { success } = await c.env[name].limit({ key: ip });
  return !success;
}

/** API middleware: 429 `rate_limited` once the client is over the limit. */
export function rateLimit<E extends { Bindings: Env }>(name: RateLimitName): MiddlewareHandler<E> {
  return async (c, next) => {
    if (await isRateLimited(c, name)) {
      c.header("Retry-After", "60");
      return apiError(c, 429, "rate_limited");
    }
    return next();
  };
}
