// Cloudflare's list of destination addresses, the only ones party emails can go
// to. The list belongs to the whole account and also holds the address the
// domain's own mail is forwarded to, so this file can only read the list and
// add to it. It must never get a function that changes or deletes an address.
// Never log the token, an address or an answer from here.

import { z } from "zod";

const API = "https://api.cloudflare.com/client/v4";
const PER_PAGE = 50;
/** Far above the 200 addresses Cloudflare allows; a list that long is not trusted. */
const MAX_PAGES = 10;
const TIMEOUT_MS = 8000;

/** Destination addresses Cloudflare allows per account. */
export const ADDRESS_LIMIT = 200;

export interface AddressConfig {
  accountId: string;
  token: string;
}

/** The settings when adding addresses is switched on, otherwise null. Always off in development. */
export function addressConfig(env: Env): AddressConfig | null {
  const accountId = env.CLOUDFLARE_ACCOUNT_ID ?? "";
  const token = env.EMAIL_ADDRESSES_TOKEN ?? "";
  return env.ENVIRONMENT === "production" && accountId && token ? { accountId, token } : null;
}

/** Lowercased address → whether its owner confirmed it. */
export type AddressList = ReadonlyMap<string, boolean>;
export type ListProblem = "no_access" | "unavailable";
export type ListResult = { ok: true; addresses: AddressList } | { ok: false; reason: ListProblem };
export type AddResult = { outcome: "added" | "no_access" | "refused" | "unavailable"; code: number | null };

const listBody = z.object({
  success: z.literal(true),
  result: z.array(z.object({ email: z.string(), verified: z.string().nullish() })),
});
const errorBody = z.object({ errors: z.array(z.object({ code: z.number().int() })) });

function request(config: AddressConfig, method: "GET" | "POST", query: string, body?: string): Promise<Response> {
  return fetch(`${API}/accounts/${encodeURIComponent(config.accountId)}/email/routing/addresses${query}`, {
    method,
    headers: { Authorization: `Bearer ${config.token}`, ...(body ? { "Content-Type": "application/json" } : {}) },
    body,
    redirect: "manual",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
}

function isNoAccess(status: number): boolean {
  return status === 401 || status === 403;
}

/**
 * The whole list, or why it could not be read. Never a part of it: an address
 * missing from a partial list would be added again. Cloudflare's `verified`
 * filter is true by default, so both halves are asked for by name.
 */
export async function fetchAddresses(config: AddressConfig): Promise<ListResult> {
  const addresses = new Map<string, boolean>();
  try {
    for (const verified of ["true", "false"]) {
      for (let page = 1; ; page++) {
        if (page > MAX_PAGES) return { ok: false, reason: "unavailable" };
        const res = await request(config, "GET", `?verified=${verified}&per_page=${PER_PAGE}&page=${page}`);
        if (!res.ok) return { ok: false, reason: isNoAccess(res.status) ? "no_access" : "unavailable" };
        const { result } = listBody.parse(await res.json());
        for (const row of result) {
          const email = row.email.toLowerCase();
          addresses.set(email, Boolean(row.verified) || addresses.get(email) === true);
        }
        if (result.length < PER_PAGE) break;
      }
    }
  } catch {
    return { ok: false, reason: "unavailable" };
  }
  return { ok: true, addresses };
}

/** Adds one address; Cloudflare then emails its owner a confirmation link. Never throws. */
export async function addAddress(config: AddressConfig, email: string): Promise<AddResult> {
  try {
    const res = await request(config, "POST", "", JSON.stringify({ email }));
    const body: unknown = await res.json().catch(() => null);
    if (res.ok && z.object({ success: z.literal(true) }).safeParse(body).success) return { outcome: "added", code: null };
    const errors = errorBody.safeParse(body);
    const code = errors.success ? (errors.data.errors[0]?.code ?? null) : null;
    if (isNoAccess(res.status)) return { outcome: "no_access", code };
    if (res.status === 429 || res.status >= 500) return { outcome: "unavailable", code };
    return { outcome: "refused", code };
  } catch {
    return { outcome: "unavailable", code: null };
  }
}
