import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { api } from "./api";
import { Loader } from "./loader";

export type { LoadState } from "./loader";

/**
 * Loads a GET resource, and loads it again whenever the tab becomes visible
 * or the connection is back.
 * Opened before: the last answer shows at once, and is asked again all the same.
 * `fresh` waits for the new answer instead, for a form that starts from it.
 * `setData` takes the fresh state an action returned; `reload` fetches it.
 * A failed reload keeps the data already shown, unless it is no longer ours to see.
 */
export function useApiData<T>(path: string, { fresh = false }: { fresh?: boolean } = {}) {
  const loader = useMemo(() => new Loader<T>(path, (address) => api<T>(address), fresh), [path, fresh]);
  const state = useSyncExternalStore(loader.subscribe, loader.getState);
  useEffect(() => {
    const stop = loader.start();
    const stopWatching = whenVisible(() => void loader.reload());
    return () => {
      stopWatching();
      stop();
    };
  }, [loader]);
  return { state, reload: loader.reload, setData: loader.set };
}

/** Calls back whenever the tab becomes visible again, or the connection is back while it is. */
export function whenVisible(callback: () => void): () => void {
  const onChange = () => {
    if (document.visibilityState === "visible") callback();
  };
  document.addEventListener("visibilitychange", onChange);
  window.addEventListener("online", onChange);
  return () => {
    document.removeEventListener("visibilitychange", onChange);
    window.removeEventListener("online", onChange);
  };
}

const TICK_MS = 30_000;

/**
 * The current time, moved on every 30 seconds. With `serverNow` it follows the
 * server's clock from the moment that value arrived, so rules match the API.
 */
export function useNow(serverNow?: number): number {
  const [now, setNow] = useState(() => serverNow ?? Date.now());
  const [base, setBase] = useState(serverNow);
  if (base !== serverNow) {
    setBase(serverNow);
    if (serverNow !== undefined) setNow(serverNow);
  }
  useEffect(() => {
    const receivedAt = Date.now();
    const id = window.setInterval(() => {
      setNow(serverNow === undefined ? Date.now() : serverNow + Date.now() - receivedAt);
    }, TICK_MS);
    return () => window.clearInterval(id);
  }, [serverNow]);
  return now;
}
