// The "Stop these emails" token in every email. It can only switch emails off:
// it is signed for that purpose alone, has another shape than a personal link,
// and no route but the switch-off routes reads it.

import { toBase64Url } from "./crypto";

const PURPOSE = "email-off";
const SHAPE = /^([A-Za-z0-9_-]{1,64})\.([A-Za-z0-9_-]{43})$/;

async function key(secret: string, usage: "sign" | "verify"): Promise<CryptoKey> {
  return crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [usage]);
}

function fromBase64Url(value: string): Uint8Array<ArrayBuffer> {
  const binary = atob(value.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

/** "<person id>.<base64url(HMAC-SHA-256(secret, "email-off:<person id>"))>". */
export async function emailOffToken(secret: string, personId: string): Promise<string> {
  const signature = await crypto.subtle.sign("HMAC", await key(secret, "sign"), new TextEncoder().encode(`${PURPOSE}:${personId}`));
  return `${personId}.${toBase64Url(new Uint8Array(signature))}`;
}

/** The person id when the token is genuine, otherwise null. */
export async function verifyEmailOffToken(secret: string, token: string | undefined): Promise<string | null> {
  const match = SHAPE.exec(token ?? "");
  if (!match) return null;
  const [, personId = "", signature = ""] = match;
  let bytes: Uint8Array<ArrayBuffer>;
  try {
    bytes = fromBase64Url(signature);
  } catch {
    return null;
  }
  const ok = await crypto.subtle.verify("HMAC", await key(secret, "verify"), bytes, new TextEncoder().encode(`${PURPOSE}:${personId}`));
  return ok ? personId : null;
}
