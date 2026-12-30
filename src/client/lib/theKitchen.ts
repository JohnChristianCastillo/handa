// The one kitchen of the whole app: it keeps saving when someone goes to another
// area, and sends the ticks that waited on this device wherever Handa opens.

import { useSyncExternalStore } from "react";
import { PERSON_COOKIE } from "../../shared/rules";
import { api } from "./api";
import { kitchenDisk } from "./kitchenDisk";
import { KitchenStore } from "./kitchenStore";
import { whenVisible } from "./useApiData";

export const kitchenStore = new KitchenStore(api, kitchenDisk);

/** Who logged in here last, or null when that was before Handa wrote it down. */
function lastLogin(): string | null {
  const found = document.cookie.split("; ").find((one) => one.startsWith(`${PERSON_COOKIE}=`));
  return found ? decodeURIComponent(found.slice(PERSON_COOKIE.length + 1)) : null;
}

/** Once, when the app starts. */
export function openKitchen(): void {
  void kitchenStore.open(lastLogin());
  whenVisible(kitchenStore.sendWaiting);
}

/** True when this device has a shopping list to show without signal. */
export function useStoredKitchen(): boolean {
  return useSyncExternalStore(kitchenStore.subscribe, kitchenStore.isStored);
}
