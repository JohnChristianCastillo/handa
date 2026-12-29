import { useEffect } from "react";

/** Not every browser has it, and only secure pages get it. */
export const CAN_KEEP_SCREEN_ON = "wakeLock" in navigator;

/** Keeps the screen on while `on` and this page is visible. A refusal, e.g. to save the battery, is never an error. */
export function useKeepScreenOn(on: boolean): void {
  useEffect(() => {
    if (!on || !CAN_KEEP_SCREEN_ON) return;
    let lock: WakeLockSentinel | null = null;
    let asking = false;
    let ended = false;
    const letGo = (one: WakeLockSentinel) => void one.release().catch(() => undefined);

    // The browser lets go by itself when the page is hidden, so ask again when it is back.
    async function ask() {
      if (asking || document.visibilityState !== "visible" || (lock && !lock.released)) return;
      asking = true;
      try {
        const next = await navigator.wakeLock.request("screen");
        if (ended) letGo(next);
        else lock = next;
      } catch {
        // Refused: the screen goes off as usual.
      } finally {
        asking = false;
      }
    }

    const onVisible = () => void ask();
    onVisible();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      ended = true;
      document.removeEventListener("visibilitychange", onVisible);
      if (lock) letGo(lock);
    };
  }, [on]);
}
