import { joinList, t } from "../i18n";
import { ApiRequestError } from "./api";

/** A message the user can act on, for any error thrown by an API call. */
export function errorMessage(error: unknown): string {
  if (!(error instanceof ApiRequestError)) return t("error.generic");
  switch (error.code) {
    case "network":
      return t("error.network");
    case "rate_limited":
      return t("error.rateLimited");
    case "not_logged_in":
      return t("error.notLoggedIn");
    case "login_expired":
    case "unauthorized":
    case "forbidden":
      return t("error.adminLogin");
    case "not_found":
      return t("error.notFound");
    case "invalid_input":
    case "invalid_json":
      return t("error.invalidInput");
    case "too_many_changes":
      return t("account.kitchenTooMany");
    case "too_many_ideas":
      return t("error.tooManyIdeas");
    case "too_many_items":
      return t("error.tooManyItems");
    case "too_many_meals":
      return t("error.tooManyMeals");
    case "still_sharing":
      return t("sharing.stillSharing");
    case "already_joined":
      return t("sharing.alreadyJoined");
    case "not_owner":
      return t("sharing.notOwner");
    case "kitchen_full":
      return t("sharing.fullError");
    case "too_many_ingredients":
      return t("error.tooManyIngredients");
    case "photo_too_large":
      return t("photo.tooLarge");
    case "photo_type":
      return t("photo.unreadable");
    case "recipe_url":
      return t("recipe.badLink");
    case "recipe_limit":
      return t("recipes.fullError");
    case "not_shared":
      return t("toParty.notShared");
    case "amount_too_long":
      return t("toParty.amountTooLong");
    case "kitchen_off":
      return t("people.kitchenIsOff");
    case "name_taken":
      return t("people.taken", { names: joinList(error.names) });
    case "party_started":
      return t("adminParty.emailStarted");
    case "bad_email_token":
      return t("stopEmails.invalid");
    case "no_host":
      return t("admin.noHost");
    case "link_secret_missing":
      return t("people.linkSecretMissing");
    case "google_connected":
      return t("people.googleConnected");
    case "not_a_guest":
      return t("adminParty.notAGuest");
    case "unknown_person":
      return t("adminParty.unknownPerson");
    case "lock_after_start":
      return t("adminParty.lockAfterStart");
    default:
      return changedMessage(error) ?? t("error.generic");
  }
}

/**
 * When an action failed because the party changed in the meantime: what changed.
 * The caller then loads the current state. Null for any other error.
 */
export function changedMessage(error: unknown): string | null {
  if (!(error instanceof ApiRequestError)) return null;
  switch (error.code) {
    case "locked":
      return t("changed.locked");
    case "started":
      return t("changed.started");
    case "taken":
      return t("changed.taken");
    case "not_author":
      return t("changed.notAuthor");
    case "not_found":
      return t("changed.gone");
    case "getting":
      return t("changed.getting", { name: error.names[0] ?? "?" });
    case "bought":
      return t("changed.bought");
    case "ended":
      return t("changed.ended");
    case "order_changed":
      return t("changed.order");
    default:
      return null;
  }
}
