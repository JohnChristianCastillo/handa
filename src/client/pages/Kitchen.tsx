import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, Outlet, useLocation, useOutletContext } from "react-router";
import type { KitchenResponse } from "../../shared/api";
import { t } from "../i18n";
import { api, ApiRequestError } from "../lib/api";
import { errorMessage } from "../lib/errors";
import { CHOOSE_DAYS, isShoppingDays, kitchenSections, type ShoppingDays } from "../lib/kitchen";
import { useApiData, type LoadState } from "../lib/useApiData";

type Apply = (view: KitchenResponse) => KitchenResponse;

export interface Kitchen {
  /** The kitchen as it will be once everything being saved is saved. */
  state: LoadState<KitchenResponse>;
  /**
   * Saves a change, after the ones before it, so an older answer never replaces a
   * newer one. `apply` shows it at once. Throws when it could not be saved.
   */
  change: <T extends KitchenResponse>(path: string, method: "POST" | "PATCH" | "PUT" | "DELETE", body?: unknown, apply?: Apply) => Promise<T>;
  /** Asks for the kitchen again, unless something is being saved: that answer is newer. */
  refresh: () => void;
  days: ShoppingDays;
  setDays: (days: ShoppingDays) => void;
}

const DAYS_KEY = "handa.shoppingDays";

function readDays(): ShoppingDays {
  if (!CHOOSE_DAYS) return "7";
  try {
    const saved = window.localStorage.getItem(DAYS_KEY);
    return isShoppingDays(saved) ? saved : "7";
  } catch {
    return "7";
  }
}

function useKitchenState(): Kitchen {
  const { state, reload, setData } = useApiData<KitchenResponse>("/api/kitchen");
  const [pending, setPending] = useState<readonly { id: number; apply: Apply }[]>([]);
  const [days, setDaysState] = useState(readDays);
  const lastId = useRef(0);
  const saving = useRef(0);
  const queue = useRef<Promise<unknown>>(Promise.resolve());

  const change = useCallback<Kitchen["change"]>(
    async <T extends KitchenResponse>(path: string, method: "POST" | "PATCH" | "PUT" | "DELETE", body?: unknown, apply?: Apply) => {
      const id = ++lastId.current;
      saving.current++;
      if (apply) setPending((current) => [...current, { id, apply }]);
      const answer = queue.current.then(() => api<T>(`/api/kitchen${path}`, { method, body }));
      queue.current = answer.catch(() => undefined);
      try {
        const view = await answer;
        setData(view);
        return view;
      } catch (error) {
        // Refused, so the kitchen is not what this page shows.
        if (error instanceof ApiRequestError && (error.status === 404 || error.status === 409)) void reload();
        throw error;
      } finally {
        saving.current--;
        setPending((current) => current.filter((one) => one.id !== id));
      }
    },
    [reload, setData],
  );

  const refresh = useCallback(() => {
    if (saving.current === 0) void reload();
  }, [reload]);

  const setDays = useCallback((next: ShoppingDays) => {
    setDaysState(next);
    try {
      window.localStorage.setItem(DAYS_KEY, next);
    } catch {
      // Storage is unavailable: the choice lasts until the page is closed.
    }
  }, []);

  const shown = useMemo<LoadState<KitchenResponse>>(
    () => (state.status === "ready" ? { status: "ready", data: pending.reduce((view, { apply }) => apply(view), state.data) } : state),
    [state, pending],
  );

  return { state: shown, change, refresh, days, setDays };
}

/**
 * Around the pages of the kitchen: they share one shopping list, so going from
 * Recipes to Shopping never loses a tick that is still being saved.
 */
export function KitchenArea() {
  const kitchen = useKitchenState();
  const { refresh } = kitchen;
  const { pathname } = useLocation();
  const loadedFor = useRef(pathname);
  useEffect(() => {
    // A recipe may have changed on the page before this one.
    if (loadedFor.current === pathname) return;
    loadedFor.current = pathname;
    refresh();
  }, [pathname, refresh]);
  return <Outlet context={kitchen} />;
}

export function useKitchen(): Kitchen {
  return useOutletContext<Kitchen>();
}

/** What to say when a change in the kitchen failed. */
export function kitchenError(error: unknown): string {
  return error instanceof ApiRequestError && error.code === "not_found" ? t("kitchen.gone") : errorMessage(error);
}

/** Shopping, with the number of rows still to buy, and Recipes. */
export function KitchenTabs({ current, atPage = true }: { current: "shopping" | "recipes"; /** False on a page below the tab's own. */ atPage?: boolean }) {
  const { state, days } = useKitchen();
  const count = state.status === "ready" ? kitchenSections(state.data, days).toBuy.length : 0;
  const mark = (tab: typeof current) => (tab === current ? (atPage ? "page" : "true") : undefined);
  return (
    <nav className="hd-tabs hd-tabs--kitchen on-ground" aria-label={t("kitchen.tabs")}>
      <Link to="/shopping" className="hd-tab" aria-current={mark("shopping")}>
        {count > 0 ? t("tabs.shoppingCount", { count }) : t("tabs.shopping")}
      </Link>
      <Link to="/recipes" className="hd-tab" aria-current={mark("recipes")}>
        {t("recipes.title")}
      </Link>
    </nav>
  );
}
