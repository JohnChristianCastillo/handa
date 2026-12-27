// Logging in with Google: the authorization code flow with PKCE, state and
// nonce, run entirely on the server. No Google script is loaded on any page;
// the browser only goes to Google after someone taps the button.

import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";
import { toBase64Url } from "./crypto";

const AUTHORIZE_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const KEYS_URL = "https://www.googleapis.com/oauth2/v3/certs";
const ISSUERS = ["https://accounts.google.com", "accounts.google.com"];
/** Only the account id and the email address: nothing else is asked for. */
const SCOPES = "openid email";

/** How the Worker talks to Google. Tests pass local keys and a fake token endpoint. */
export interface GoogleProvider {
  /** Google's published signing keys for ID tokens. */
  keys: JWTVerifyGetKey;
  /** POSTs this form to Google's token endpoint. */
  exchangeCode: (form: URLSearchParams) => Promise<Response>;
}

let remoteKeys: JWTVerifyGetKey | undefined;

export const remoteGoogle: GoogleProvider = {
  get keys() {
    remoteKeys ??= createRemoteJWKSet(new URL(KEYS_URL));
    return remoteKeys;
  },
  exchangeCode: (form) =>
    fetch(TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body: form,
    }),
};

export interface GoogleConfig {
  clientId: string;
  clientSecret: string;
}

/** Both settings, or null: then the Google routes are off and links work as before. */
export function googleConfig(env: Env): GoogleConfig | null {
  const clientId = (env.GOOGLE_CLIENT_ID ?? "").trim();
  const clientSecret = (env.GOOGLE_CLIENT_SECRET ?? "").trim();
  return clientId && clientSecret ? { clientId, clientSecret } : null;
}

/** base64url(SHA-256(verifier)), the PKCE S256 challenge. */
export async function codeChallenge(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return toBase64Url(new Uint8Array(digest));
}

interface AuthorizeParams {
  clientId: string;
  redirectUri: string;
  state: string;
  nonce: string;
  verifier: string;
}

/** The address of Google's login page for this attempt. */
export async function authorizeUrl(params: AuthorizeParams): Promise<string> {
  const url = new URL(AUTHORIZE_URL);
  url.search = new URLSearchParams({
    client_id: params.clientId,
    redirect_uri: params.redirectUri,
    response_type: "code",
    scope: SCOPES,
    state: params.state,
    nonce: params.nonce,
    code_challenge: await codeChallenge(params.verifier),
    code_challenge_method: "S256",
    // Family devices are shared: always let people pick the account.
    prompt: "select_account",
  }).toString();
  return url.toString();
}

export interface GoogleIdentity {
  sub: string;
  email: string;
}

export type ExchangeResult = { ok: true; identity: GoogleIdentity } | { ok: false; reason: "unavailable" | "refused" };

interface ExchangeParams extends GoogleConfig {
  code: string;
  verifier: string;
  redirectUri: string;
  nonce: string;
}

/**
 * Trades the code for an ID token and verifies it: signature against Google's
 * keys, issuer, audience, expiry, nonce, and a verified email address.
 * Nothing from Google is logged.
 */
export async function exchangeCode(google: GoogleProvider, params: ExchangeParams): Promise<ExchangeResult> {
  let idToken: unknown;
  try {
    const res = await google.exchangeCode(
      new URLSearchParams({
        code: params.code,
        client_id: params.clientId,
        client_secret: params.clientSecret,
        redirect_uri: params.redirectUri,
        grant_type: "authorization_code",
        code_verifier: params.verifier,
      }),
    );
    if (!res.ok) {
      console.error("Google token endpoint answered", res.status);
      return { ok: false, reason: res.status >= 500 ? "unavailable" : "refused" };
    }
    idToken = ((await res.json()) as { id_token?: unknown }).id_token;
  } catch (error) {
    console.error("Google token endpoint unreachable", error instanceof Error ? error.name : "unknown");
    return { ok: false, reason: "unavailable" };
  }
  if (typeof idToken !== "string") return { ok: false, reason: "refused" };
  return verifyIdToken(google.keys, idToken, params.clientId, params.nonce);
}

async function verifyIdToken(
  keys: JWTVerifyGetKey,
  idToken: string,
  clientId: string,
  nonce: string,
): Promise<ExchangeResult> {
  try {
    const { payload } = await jwtVerify(idToken, keys, {
      issuer: ISSUERS,
      audience: clientId,
      algorithms: ["RS256"],
      requiredClaims: ["exp", "sub"],
    });
    const { sub, email } = payload;
    if (payload["nonce"] !== nonce || payload["email_verified"] !== true) return { ok: false, reason: "refused" };
    if (typeof sub !== "string" || sub === "" || typeof email !== "string" || email === "") {
      return { ok: false, reason: "refused" };
    }
    return { ok: true, identity: { sub, email: email.toLowerCase() } };
  } catch (error) {
    // A key fetch that fails is Google being unreachable, not a bad token.
    const name = error instanceof Error ? error.name : "unknown";
    console.error("Google ID token refused", name);
    return { ok: false, reason: name === "JWKSTimeout" || name === "TypeError" ? "unavailable" : "refused" };
  }
}
