import type { MiddlewareHandler } from "hono";
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";
import { apiError } from "../lib/http";

/** Returns the key set used to verify Access JWTs for a team domain. */
export type AccessKeys = (teamDomain: string) => JWTVerifyGetKey;

export interface AdminVariables {
  adminEmail: string;
}

const remoteKeySets = new Map<string, JWTVerifyGetKey>();

/** Cloudflare's published Access signing keys, fetched and cached by jose. */
export const remoteAccessKeys: AccessKeys = (teamDomain) => {
  let keys = remoteKeySets.get(teamDomain);
  if (!keys) {
    keys = createRemoteJWKSet(new URL(`https://${teamDomain}/cdn-cgi/access/certs`));
    remoteKeySets.set(teamDomain, keys);
  }
  return keys;
};

export function parseAdminEmails(value: string | undefined): string[] {
  return (value ?? "")
    .split(",")
    .map((email) => email.trim().toLowerCase())
    .filter(Boolean);
}

/** "https://team.cloudflareaccess.com/" and "team.cloudflareaccess.com" both work. */
export function normalizeTeamDomain(value: string | undefined): string {
  return (value ?? "")
    .trim()
    .replace(/^https?:\/\//i, "")
    .replace(/\/+$/, "")
    .toLowerCase();
}

type AdminCheck = { ok: true; email: string } | { ok: false; status: 401 | 403; error: string };

/**
 * Verifies the Cloudflare Access JWT in Cf-Access-Jwt-Assertion (signature,
 * issuer, audience) and checks the email against ADMIN_EMAILS. Anything
 * missing or misconfigured is rejected.
 */
export async function verifyAccessJwt(
  token: string | undefined,
  env: Env,
  accessKeys: AccessKeys,
): Promise<AdminCheck> {
  if (!token) {
    return { ok: false, status: 401, error: "unauthorized" };
  }
  const allowed = parseAdminEmails(env.ADMIN_EMAILS);
  const teamDomain = normalizeTeamDomain(env.ACCESS_TEAM_DOMAIN);
  const audience = (env.ACCESS_AUD ?? "").trim();
  if (!teamDomain || !audience || allowed.length === 0) {
    return { ok: false, status: 403, error: "forbidden" };
  }

  let email: string | undefined;
  try {
    const { payload } = await jwtVerify(token, accessKeys(teamDomain), {
      issuer: `https://${teamDomain}`,
      audience,
      algorithms: ["RS256"],
    });
    email = typeof payload["email"] === "string" ? payload["email"].toLowerCase() : undefined;
  } catch {
    return { ok: false, status: 403, error: "forbidden" };
  }

  if (!email || !allowed.includes(email)) {
    return { ok: false, status: 403, error: "forbidden" };
  }
  return { ok: true, email };
}

/**
 * Admin guard. Cloudflare Access protects /admin* and /api/admin/* at the edge;
 * this verifies its JWT again in the Worker. Only ENVIRONMENT=development
 * (local .dev.vars) skips the check.
 */
export function adminAuth(
  accessKeys: AccessKeys,
): MiddlewareHandler<{ Bindings: Env; Variables: AdminVariables }> {
  return async (c, next) => {
    if (c.env.ENVIRONMENT === "development") {
      c.set("adminEmail", parseAdminEmails(c.env.ADMIN_EMAILS)[0] ?? "admin@localhost");
      return next();
    }
    const check = await verifyAccessJwt(c.req.header("Cf-Access-Jwt-Assertion"), c.env, accessKeys);
    if (!check.ok) {
      return apiError(c, check.status, check.error);
    }
    c.set("adminEmail", check.email);
    return next();
  };
}
