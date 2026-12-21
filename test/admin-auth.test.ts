import { exports } from "cloudflare:workers";
import { generateKeyPair } from "jose";
import { describe, expect, it } from "vitest";
import { normalizeTeamDomain, parseAdminEmails } from "../src/worker/admin/auth";
import { accessJwt, adminRequest, ORIGIN } from "./helpers";

describe("admin auth", () => {
  it("rejects a request without the Access header in production (deployed app)", async () => {
    const res = await exports.default.fetch(`${ORIGIN}/api/admin/parties`);
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "unauthorized" });
  });

  it("rejects a request without the Access header", async () => {
    const res = await adminRequest("/me", { token: null });
    expect(res.status).toBe(401);
  });

  it("accepts a valid Access JWT for an admin email", async () => {
    const res = await adminRequest("/me");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ email: "admin@example.com" });
  });

  it("matches the admin email case-insensitively", async () => {
    const res = await adminRequest("/me", { token: await accessJwt({ email: "Admin@Example.COM" }) });
    expect(res.status).toBe(200);
  });

  it("rejects a JWT for another application (bad aud)", async () => {
    const res = await adminRequest("/me", { token: await accessJwt({ aud: "other-app" }) });
    expect(res.status).toBe(403);
  });

  it("rejects a JWT for an email that is not an admin", async () => {
    const res = await adminRequest("/me", { token: await accessJwt({ email: "someone@example.com" }) });
    expect(res.status).toBe(403);
  });

  it("rejects a JWT from another issuer", async () => {
    const res = await adminRequest("/me", { token: await accessJwt({ iss: "https://evil.cloudflareaccess.com" }) });
    expect(res.status).toBe(403);
  });

  it("rejects a JWT signed with another key", async () => {
    const { privateKey } = await generateKeyPair("RS256");
    const res = await adminRequest("/me", { token: await accessJwt({ privateKey }) });
    expect(res.status).toBe(403);
  });

  it("rejects an expired JWT", async () => {
    const res = await adminRequest("/me", { token: await accessJwt({ expiresIn: "-1m" }) });
    expect(res.status).toBe(403);
  });

  it("rejects garbage in the header", async () => {
    const res = await adminRequest("/me", { token: "not-a-jwt" });
    expect(res.status).toBe(403);
  });

  it("fails closed when Access is not configured", async () => {
    for (const missing of [{ ACCESS_AUD: "" }, { ACCESS_TEAM_DOMAIN: "" }, { ADMIN_EMAILS: "" }]) {
      const res = await adminRequest("/me", { env: missing });
      expect(res.status).toBe(403);
    }
  });

  it("skips the check only when ENVIRONMENT is exactly development", async () => {
    const dev = await adminRequest("/me", { token: null, env: { ENVIRONMENT: "development" } });
    expect(dev.status).toBe(200);
    expect(await dev.json()).toEqual({ email: "admin@example.com" });

    for (const ENVIRONMENT of ["production", "Development", "dev", "", " development"]) {
      const res = await adminRequest("/me", { token: null, env: { ENVIRONMENT } });
      expect(res.status, `ENVIRONMENT=${JSON.stringify(ENVIRONMENT)}`).toBe(401);
    }
  });

  it("parses settings", () => {
    expect(parseAdminEmails(" A@x.com, b@y.com ,,")).toEqual(["a@x.com", "b@y.com"]);
    expect(parseAdminEmails(undefined)).toEqual([]);
    expect(normalizeTeamDomain("https://Team.cloudflareaccess.com/")).toBe("team.cloudflareaccess.com");
  });
});
