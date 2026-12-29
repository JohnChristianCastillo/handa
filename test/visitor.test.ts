import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MeResponse, Visitor } from "../src/shared/api";

const KEY = "handa.visitor";
const anna: Visitor = { me: { id: "a", name: "Anna" }, kitchen: true, isAdmin: true };
const ben: Visitor = { me: { id: "b", name: "Ben" }, kitchen: true, isAdmin: false };

let stored: Map<string, string>;

/** Not a literal in the import: the API client uses browser types that the tests do not have. */
const API_CLIENT: string = "../src/client/lib/api.ts";

/** The app after a full page load: an empty memory, and the same tab storage. */
async function loadPage() {
  vi.resetModules();
  const { api } = (await import(API_CLIENT)) as { api: (path: string) => Promise<unknown> };
  return { api, ...(await import("../src/client/lib/visitor")) };
}

beforeEach(() => {
  stored = new Map();
  vi.stubGlobal("sessionStorage", {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => void stored.set(key, value),
    removeItem: (key: string) => void stored.delete(key),
  });
});
afterEach(() => vi.unstubAllGlobals());

describe("the visitor after a full page load", () => {
  it("is still known, with only what the header needs", async () => {
    const answer = {
      ...anna,
      me: { ...anna.me, extra: "x" },
      google: { available: true, email: "anna@example.com" },
      emails: { on: true },
      upcoming: [],
      earlier: [],
      now: 1,
    } as MeResponse;
    (await loadPage()).rememberVisitor(answer);
    expect([...stored.keys()]).toEqual([KEY]);
    expect(JSON.parse(stored.get(KEY)!)).toEqual(anna);
    expect((await loadPage()).rememberedVisitor()).toEqual(anna);
  });

  it("is gone after logging out", async () => {
    const page = await loadPage();
    page.rememberVisitor(anna);
    page.rememberVisitor(null);
    expect(stored.size).toBe(0);
    expect(page.rememberedVisitor()).toBeNull();
    expect((await loadPage()).rememberedVisitor()).toBeNull();
  });

  it("is gone after not_logged_in, and stays after another refusal", async () => {
    (await loadPage()).rememberVisitor(anna);
    const page = await loadPage();
    const refuse = (error: string, status: number) => vi.stubGlobal("fetch", () => Promise.resolve(Response.json({ error }, { status })));
    refuse("server_error", 500);
    await expect(page.api("/api/me")).rejects.toMatchObject({ code: "server_error" });
    expect(stored.size).toBe(1);
    refuse("not_logged_in", 401);
    await expect(page.api("/api/me")).rejects.toMatchObject({ code: "not_logged_in" });
    expect(stored.size).toBe(0);
    expect(page.rememberedVisitor()).toBeNull();
  });

  it("is replaced by another person", async () => {
    (await loadPage()).rememberVisitor(anna);
    const page = await loadPage();
    expect(page.rememberedVisitor()).toEqual(anna);
    page.rememberVisitor(ben);
    expect(stored.get(KEY)).not.toContain("Anna");
    expect((await loadPage()).rememberedVisitor()).toEqual(ben);
  });

  it.each(["", "{", "null", "7", '"Anna"', "[]", '{"me":null,"kitchen":true,"isAdmin":true}', '{"me":{"id":"a"},"kitchen":true,"isAdmin":true}', '{"me":{"id":"a","name":"Anna"},"kitchen":"yes","isAdmin":true}'])(
    "is not known from a broken value: %s",
    async (value) => {
      stored.set(KEY, value);
      expect((await loadPage()).rememberedVisitor()).toBeNull();
    },
  );

  it("is only in memory where storage is blocked", async () => {
    const blocked = () => {
      throw new Error("blocked");
    };
    vi.stubGlobal("sessionStorage", { getItem: blocked, setItem: blocked, removeItem: blocked });
    const page = await loadPage();
    expect(page.rememberedVisitor()).toBeNull();
    page.rememberVisitor(anna);
    expect(page.rememberedVisitor()).toEqual(anna);
    page.rememberVisitor(null);
    expect(page.rememberedVisitor()).toBeNull();
  });
});
