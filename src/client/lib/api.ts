// Small fetch wrapper for the site's own API. JSON in, JSON out.

import type { ApiError } from "../../shared/api";

export class ApiRequestError extends Error {
  readonly status: number;
  /** The API's error code, or "network" / "login_expired". */
  readonly code: string;
  /** With name_taken: the names that already exist. */
  readonly names: string[];

  constructor(status: number, code: string, names: string[] = []) {
    super(`API error ${status}: ${code}`);
    this.status = status;
    this.code = code;
    this.names = names;
  }
}

interface RequestOptions {
  method?: "GET" | "POST" | "PATCH" | "DELETE" | "PUT";
  body?: unknown;
}

export async function api<T>(path: string, { method = "GET", body }: RequestOptions = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      // Writes always send JSON (the API rejects anything else).
      ...(method === "GET" ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body ?? {}) }),
      credentials: "same-origin",
      // Behind Cloudflare Access an expired login answers with a redirect to
      // the login page; treat that as "log in again" instead of following it.
      redirect: "manual",
    });
  } catch {
    throw new ApiRequestError(0, "network");
  }
  if (res.type === "opaqueredirect") {
    throw new ApiRequestError(401, "login_expired");
  }
  if (!res.ok) {
    let error: ApiError = { error: res.status === 401 ? "login_expired" : "server_error" };
    try {
      error = (await res.json()) as ApiError;
    } catch {
      // Not JSON; keep the generic code.
    }
    throw new ApiRequestError(res.status, error.error, error.names);
  }
  if (res.status === 204) {
    return undefined as T;
  }
  return (await res.json()) as T;
}

/** Path for an API resource, with every id encoded. */
export function apiPath(strings: TemplateStringsArray, ...ids: string[]): string {
  return strings.reduce((path, part, i) => path + part + (i < ids.length ? encodeURIComponent(ids[i] ?? "") : ""), "");
}
