// Small fetch wrapper for the site's own API. JSON in, JSON out.

import type { ApiError } from "../../shared/api";
import { forgetAnswers } from "./answers";
import { rememberVisitor } from "./visitor";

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
  /** Gives up after this many milliseconds, as if there were no connection. */
  timeout?: number;
}

export function api<T>(path: string, { method = "GET", body, timeout }: RequestOptions = {}): Promise<T> {
  // Writes send JSON; the API rejects anything else (except a photo upload).
  const signal = timeout === undefined ? null : AbortSignal.timeout(timeout);
  return send<T>(path, method === "GET" ? { method, signal } : { method, signal, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body ?? {}) });
}

/** A file upload: multipart, with the boundary set by the browser. */
export function upload<T>(path: string, form: FormData): Promise<T> {
  return send<T>(path, { method: "PUT", body: form });
}

async function send<T>(path: string, init: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      ...init,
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
    let error: ApiError = { error: res.status === 401 ? "login_expired" : res.status === 413 ? "photo_too_large" : "server_error" };
    try {
      error = (await res.json()) as ApiError;
    } catch {
      // Not JSON; keep the generic code.
    }
    if (error.error === "not_logged_in") {
      rememberVisitor(null);
      forgetAnswers();
    }
    throw new ApiRequestError(res.status, error.error, error.names);
  }
  if (res.status === 204) {
    return undefined as T;
  }
  try {
    return (await res.json()) as T;
  } catch {
    // The connection was lost halfway through the answer.
    throw new ApiRequestError(0, "network");
  }
}

/** Path for an API resource, with every id encoded. */
export function apiPath(strings: TemplateStringsArray, ...ids: string[]): string {
  return strings.reduce((path, part, i) => path + part + (i < ids.length ? encodeURIComponent(ids[i] ?? "") : ""), "");
}
