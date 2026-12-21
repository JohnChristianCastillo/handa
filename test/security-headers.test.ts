import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import staticHeaders from "../public/_headers?raw";
import { SECURITY_HEADERS } from "../src/worker/security";

function parseHeadersFile(text: string): Record<string, string> {
  const headers: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s+([A-Za-z-]+):\s*(.+)$/.exec(line);
    if (match?.[1] && match[2]) {
      headers[match[1]] = match[2].trim();
    }
  }
  return headers;
}

describe("security headers", () => {
  it("are set on Worker responses", async () => {
    const res = await exports.default.fetch("https://handa.test/api/health");
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
      expect(res.headers.get(name)).toBe(value);
    }
  });

  it("are set on error responses too", async () => {
    const res = await exports.default.fetch("https://handa.test/j/unknown");
    expect(res.status).toBe(404);
    expect(res.headers.get("Referrer-Policy")).toBe("no-referrer");
    expect(res.headers.get("Content-Security-Policy")).toBe(SECURITY_HEADERS["Content-Security-Policy"]);
  });

  it("match the static asset headers in public/_headers", () => {
    expect(parseHeadersFile(staticHeaders)).toEqual(SECURITY_HEADERS);
  });

  it("forbid inline scripts and framing", () => {
    const csp = SECURITY_HEADERS["Content-Security-Policy"];
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).not.toContain("unsafe-inline");
  });
});
