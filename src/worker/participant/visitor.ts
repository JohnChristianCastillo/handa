import type { PersonRef, Visitor } from "../../shared/api";
import { parseAdminEmails } from "../admin/auth";
import { hasKitchen } from "../store/kitchen";
import * as people from "../store/people";

/**
 * Whether to show this person the way to the admin pages: their connected Google
 * address is an admin's. It opens nothing by itself, the admin guard checks every
 * request. In local development, where that guard is off, "This is me" counts too.
 */
async function isAdmin(env: Env, personId: string): Promise<boolean> {
  const email = await people.googleEmailOf(env.PEOPLE, personId);
  if (email && parseAdminEmails(env.ADMIN_EMAILS).includes(email.trim().toLowerCase())) return true;
  return env.ENVIRONMENT === "development" && (await people.getHost(env.PEOPLE))?.id === personId;
}

/** Who is logged in and which areas they have, for the header of every page. */
export async function visitorOf(env: Env, me: PersonRef): Promise<Visitor> {
  const [kitchen, admin] = await Promise.all([hasKitchen(env.DB, me.id), isAdmin(env, me.id)]);
  return { me, kitchen, isAdmin: admin };
}
