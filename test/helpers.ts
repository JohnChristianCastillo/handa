import { env } from "cloudflare:test";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type JWTPayload } from "jose";
import { createApp } from "../src/worker/app";

export const ORIGIN = "https://handa.test";
export const ADMIN_EMAIL = "admin@example.com";
export const TEAM_DOMAIN = "test-team.cloudflareaccess.com";
export const AUD = "test-aud";

// A stand-in for Cloudflare Access: our own key pair and key set.
const accessKeyPair = await generateKeyPair("RS256");
const accessJwk = { ...(await exportJWK(accessKeyPair.publicKey)), kid: "test-key", alg: "RS256" };
const localKeys = createLocalJWKSet({ keys: [accessJwk] });

/** The app wired to the local key set instead of Cloudflare's certs endpoint. */
export const testApp = createApp({ accessKeys: () => localKeys });

interface TokenOptions {
  email?: string;
  aud?: string;
  iss?: string;
  expiresIn?: string;
  privateKey?: CryptoKey;
}

/** Signs a JWT shaped like the one Access sends in Cf-Access-Jwt-Assertion. */
export async function accessJwt(options: TokenOptions = {}): Promise<string> {
  const payload: JWTPayload = { email: options.email ?? ADMIN_EMAIL, type: "app" };
  return new SignJWT(payload)
    .setProtectedHeader({ alg: "RS256", kid: "test-key" })
    .setIssuer(options.iss ?? `https://${TEAM_DOMAIN}`)
    .setAudience(options.aud ?? AUD)
    .setIssuedAt()
    .setExpirationTime(options.expiresIn ?? "5m")
    .sign(options.privateKey ?? accessKeyPair.privateKey);
}

interface AdminRequest {
  method?: string;
  body?: unknown;
  token?: string | null;
  env?: Partial<Env>;
  headers?: Record<string, string>;
}

/** Calls the admin API like the admin UI does behind Access. */
export async function adminRequest(path: string, request: AdminRequest = {}): Promise<Response> {
  const method = request.method ?? "GET";
  const headers: Record<string, string> = { ...request.headers };
  const token = request.token === undefined ? await accessJwt() : request.token;
  if (token) headers["Cf-Access-Jwt-Assertion"] = token;
  let body: string | undefined;
  if (method !== "GET") {
    headers["Origin"] ??= ORIGIN;
    headers["Content-Type"] ??= "application/json";
    body = JSON.stringify(request.body ?? {});
  }
  return testApp.request(`${ORIGIN}/api/admin${path}`, { method, headers, body }, { ...env, ...request.env });
}
