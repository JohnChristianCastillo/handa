import { Hono } from "hono";
import type { HealthResponse } from "../shared/api";
import { remoteAccessKeys, type AccessKeys } from "./admin/auth";
import { adminRoutes } from "./admin/routes";
import { remoteGoogle, type GoogleProvider } from "./lib/google";
import { verifyEmailOffToken } from "./lib/emailToken";
import { apiError, noStore, requireSameOriginJson } from "./lib/http";
import { linkSecret } from "./lib/links";
import { isRateLimited } from "./lib/rateLimit";
import { serverTiming } from "./lib/timing";
import { setEmailsOn } from "./store/emails";
import { joinWithToken } from "./participant/auth";
import { googleRoutes } from "./participant/google";
import { participantRoutes } from "./participant/routes";
import { securityHeaders } from "./security";

export interface AppOptions {
  /** Keys for verifying Cloudflare Access JWTs. Tests pass local keys. */
  accessKeys?: AccessKeys;
  /** Google's keys and token endpoint. Tests pass local keys and a fake endpoint. */
  google?: GoogleProvider;
}

export function createApp({ accessKeys = remoteAccessKeys, google = remoteGoogle }: AppOptions = {}) {
  const app = new Hono<{ Bindings: Env }>();

  app.use("*", securityHeaders);
  app.use("/api/*", serverTiming);
  app.use("/api/*", noStore);
  app.use("/api/*", requireSameOriginJson);

  app.get("/api/health", (c) => c.json<HealthResponse>({ ok: true }));
  app.route("/api/admin", adminRoutes(accessKeys));
  app.route("/api", participantRoutes());

  // The built files. One that does not exist (a page from before a deploy asks for
  // it) would get index.html, with the year of caching meant for the file. Then
  // the app stays broken in that browser, so it has to be a plain 404.
  app.get("/assets/*", async (c) => {
    const file = await c.env.ASSETS.fetch(c.req.raw);
    if (!file.headers.get("Content-Type")?.startsWith("text/html")) return new Response(file.body, file);
    c.header("Cache-Control", "no-store");
    return c.text("Not found", 404);
  });

  // Personal links. The token never appears in the redirect.
  app.get("/j/:token", (c) => joinWithToken(c, c.req.param("token")));

  // Logging in with Google, and connecting it from a personal link.
  app.route("/auth/google", googleRoutes(google));

  // The List-Unsubscribe address in every email. Mail programs POST to it
  // ("one click", RFC 8058) from their own servers, so it takes no Origin or
  // JSON. Opening it shows the page with the button instead, because mail
  // programs also open links by themselves.
  app.get("/email/stop", (c) => {
    c.header("Cache-Control", "no-store");
    return c.redirect(`/stop-emails?t=${encodeURIComponent(c.req.query("t") ?? "")}`, 303);
  });
  app.post("/email/stop", async (c) => {
    c.header("Cache-Control", "no-store");
    if (await isRateLimited(c, "JOIN_LIMIT")) return c.text("Too many tries", 429);
    const secret = linkSecret(c.env);
    const personId = secret ? await verifyEmailOffToken(secret, c.req.query("t")) : null;
    if (!personId) return c.text("This link is not valid", 400);
    await setEmailsOn(c.env.DB, personId, false, Date.now());
    return c.text("Emails from Handa are off.");
  });

  app.notFound((c) => {
    if (c.req.path.startsWith("/api/")) {
      return apiError(c, 404, "not_found");
    }
    return c.text("Not found", 404);
  });

  app.onError((error, c) => {
    console.error("Unhandled error", error instanceof Error ? error.name : "unknown");
    if (c.req.path.startsWith("/api/")) {
      return apiError(c, 500, "server_error");
    }
    return c.text("Something went wrong", 500);
  });

  return app;
}
