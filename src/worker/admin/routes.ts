import { Hono } from "hono";
import type { AdminMeResponse } from "../../shared/api";
import { adminAuth, type AccessKeys, type AdminVariables } from "./auth";

type AdminEnv = { Bindings: Env; Variables: AdminVariables };

/** Admin API, mounted at /api/admin. Every route sits behind the Access check. */
export function adminRoutes(accessKeys: AccessKeys) {
  const admin = new Hono<AdminEnv>();

  admin.use("*", adminAuth(accessKeys));

  admin.get("/me", (c) => c.json<AdminMeResponse>({ email: c.get("adminEmail") }));

  return admin;
}
