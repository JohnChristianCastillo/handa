// Personal links. The token is derived from LINK_SECRET, the person id and the
// link version, so the same link can be copied again at any time and another
// app holding the same secret produces the same link. The database stores only
// the token's SHA-256.

import { toBase64Url } from "./crypto";

/** Shorter secrets count as missing: links then fail closed. */
const MIN_SECRET_LENGTH = 32;

/** Link tokens and login ids are 32 bytes in base64url. */
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export function isTokenShaped(value: string | undefined): value is string {
  return value !== undefined && TOKEN_PATTERN.test(value);
}

/** LINK_SECRET when it is usable, otherwise null. */
export function linkSecret(env: Env): string | null {
  const secret = env.LINK_SECRET ?? "";
  return secret.length >= MIN_SECRET_LENGTH ? secret : null;
}

/** base64url(HMAC-SHA-256(secret, "personal-link:<person id>:<version>")). */
export async function deriveLinkToken(secret: string, personId: string, version: number): Promise<string> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
  ]);
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(`personal-link:${personId}:${version}`));
  return toBase64Url(new Uint8Array(signature));
}
