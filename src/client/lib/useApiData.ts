import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "./api";

export type LoadState<T> = { status: "loading" } | { status: "ready"; data: T } | { status: "error"; error: unknown };

/**
 * Loads a GET resource, and loads it again whenever the tab becomes visible.
 * `setData` takes the fresh state an action returned; `reload` fetches it.
 * A failed reload keeps the data already shown.
 */
export function useApiData<T>(path: string) {
  const [state, setState] = useState<LoadState<T>>({ status: "loading" });
  const request = useRef(0);

  const reload = useCallback(async () => {
    const id = ++request.current;
    try {
      const data = await api<T>(path);
      if (id === request.current) setState({ status: "ready", data });
    } catch (error) {
      if (id === request.current) setState((current) => (current.status === "ready" ? current : { status: "error", error }));
    }
  }, [path]);

  const setData = useCallback((data: T) => {
    // Any reload still on its way is older than this.
    request.current++;
    setState({ status: "ready", data });
  }, []);

  useEffect(() => {
    void reload();
    const onVisible = () => {
      if (document.visibilityState === "visible") void reload();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [reload]);

  return { state, reload, setData };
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
