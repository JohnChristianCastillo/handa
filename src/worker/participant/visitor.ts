import type { PersonRef, Visitor } from "../../shared/api";
import { parseAdminEmails } from "../admin/auth";
import { kitchenThemeOf } from "../store/kitchen";
import * as people from "../store/people";

/**
 * Whether to show this person the way to the admin pages: their connected Google
 * address is an admin's. It opens nothing by itself, the admin guard checks every
 * request. In local development, where that guard is off, "This is me" counts too.
 */
function isAdmin(env: Env, personId: string, email: string | null, hostId: string | undefined): boolean {
  if (email && parseAdminEmails(env.ADMIN_EMAILS).includes(email.trim().toLowerCase())) return true;
  return env.ENVIRONMENT === "development" && hostId === personId;
}

/** Who is logged in and which areas they have, and the Google address that was needed for it. */
export async function visitorAndEmail(env: Env, me: PersonRef): Promise<{ visitor: Visitor; email: string | null }> {
  const [kitchenTheme, email, host] = await Promise.all([
    kitchenThemeOf(env.DB, me.id),
    people.googleEmailOf(env.PEOPLE, me.id),
    env.ENVIRONMENT === "development" ? people.getHost(env.PEOPLE) : null,
  ]);
  return { visitor: { me, kitchen: kitchenTheme !== null, kitchenTheme: kitchenTheme ?? "everyday", isAdmin: isAdmin(env, me.id, email, host?.id) }, email };
}

/** Who is logged in and which areas they have, for the header of every page. */
export async function visitorOf(env: Env, me: PersonRef): Promise<Visitor> {
  return (await visitorAndEmail(env, me)).visitor;
}
