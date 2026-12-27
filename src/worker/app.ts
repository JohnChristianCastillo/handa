import { Hono } from "hono";
import type { HealthResponse } from "../shared/api";
import { remoteAccessKeys, type AccessKeys } from "./admin/auth";
import { adminRoutes } from "./admin/routes";
import { remoteGoogle, type GoogleProvider } from "./lib/google";
import { apiError, noStore, requireSameOriginJson } from "./lib/http";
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
  app.use("/api/*", noStore);
  app.use("/api/*", requireSameOriginJson);

  app.get("/api/health", (c) => c.json<HealthResponse>({ ok: true }));
  app.route("/api/admin", adminRoutes(accessKeys));
  app.route("/api", participantRoutes());

  // Personal links. The token never appears in the redirect.
  app.get("/j/:token", (c) => joinWithToken(c, c.req.param("token")));

  // Logging in with Google, and connecting it from a personal link.
  app.route("/auth/google", googleRoutes(google));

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
