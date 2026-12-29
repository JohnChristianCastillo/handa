import { useSyncExternalStore } from "react";

/** From here on the cards stand in two columns; the same width as in styles.css. */
const WIDE = "(min-width: 1001px)";

function subscribe(changed: () => void) {
  const query = window.matchMedia(WIDE);
  query.addEventListener("change", changed);
  return () => query.removeEventListener("change", changed);
}

/** Whether there is room for two columns of cards. */
export function useWide(): boolean {
  return useSyncExternalStore(subscribe, () => window.matchMedia(WIDE).matches);
}
