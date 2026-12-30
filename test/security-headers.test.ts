import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import staticHeaders from "../public/_headers?raw";
import { SECURITY_HEADERS } from "../src/worker/security";

/** The headers `public/_headers` sets for one of its paths. */
function parseHeadersFile(text: string, path: string): Record<string, string> {
  const headers: Record<string, string> = {};
  let current = "";
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith("/")) current = line.trim();
    if (current !== path) continue;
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
    expect(parseHeadersFile(staticHeaders, "/*")).toEqual(SECURITY_HEADERS);
  });

  it("let browsers keep only the files whose names change, and the fonts, and never an old service worker", () => {
    expect(parseHeadersFile(staticHeaders, "/assets/*")).toEqual({ "Cache-Control": "public, max-age=31536000, immutable" });
    expect(parseHeadersFile(staticHeaders, "/fonts/*")).toEqual({ "Cache-Control": "public, max-age=2592000" });
    expect(parseHeadersFile(staticHeaders, "/sw.js")).toEqual({ "Cache-Control": "no-cache" });
    expect(staticHeaders.match(/Cache-Control/g)).toHaveLength(3);
  });

  it("forbid inline scripts and framing", () => {
    const csp = SECURITY_HEADERS["Content-Security-Policy"];
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).not.toContain("unsafe-inline");
  });
});
