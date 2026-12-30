import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { Link, Outlet, useLocation, useNavigate, useOutletContext } from "react-router";
import type { KitchenResponse, PersonRef } from "../../shared/api";
import { t } from "../i18n";
import { apiPath, ApiRequestError } from "../lib/api";
import { errorMessage } from "../lib/errors";
import { isShoppingDays, kitchenSections, type ShoppingDays } from "../lib/kitchen";
import type { KitchenStore } from "../lib/kitchenStore";
import { kitchenStore as store } from "../lib/theKitchen";
import { whenVisible, type LoadState } from "../lib/useApiData";
import { LoadError } from "../components/LoadError";
import { useToast } from "../components/Toast";
import { NotFoundPage } from "./MessagePages";
import { Loading, Shell, SignedOut } from "./Shell";

export interface Kitchen extends Pick<KitchenStore, "change" | "refresh" | "tick"> {
  /** The kitchen as it will be once everything being saved is saved. */
  state: LoadState<KitchenResponse>;
  /** No connection: only reading and ticking work. */
  offline: boolean;
  days: ShoppingDays;
  setDays: (days: ShoppingDays) => void;
}

const DAYS_KEY = "handa.shoppingDays";

function readDays(): ShoppingDays {
  try {
    const saved = window.localStorage.getItem(DAYS_KEY);
    return isShoppingDays(saved) ? saved : "7";
  } catch {
    return "7";
  }
}

function useKitchenState(): Kitchen {
  const state = useSyncExternalStore(store.subscribe, store.getState);
  const offline = useSyncExternalStore(store.subscribe, store.isOffline);
  const [days, setDaysState] = useState(readDays);
  useEffect(() => {
    const stop = store.start();
    const stopWatching = whenVisible(store.refresh);
    window.addEventListener("offline", store.lostSignal);
    return () => {
      window.removeEventListener("offline", store.lostSignal);
      stopWatching();
      stop();
    };
  }, []);

  const setDays = useCallback((next: ShoppingDays) => {
    setDaysState(next);
    try {
      window.localStorage.setItem(DAYS_KEY, next);
    } catch {
      // Storage is unavailable: the choice lasts until the page is closed.
    }
  }, []);

  return { state, offline, change: store.change, tick: store.tick, refresh: store.refresh, days, setDays };
}

/** Around the pages of the kitchen, which share one shopping list. Only here is the kitchen asked for: people without Kitchen never do. */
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

/** A page that needs only the kitchen itself. Without Kitchen access there is no such page. */
export function KitchenPage({ children }: { children: (view: KitchenResponse) => ReactNode }) {
  const { state } = useKitchen();
  if (state.status === "ready") return children(state.data);
  if (state.status === "loading") {
    return (
      <Shell area="kitchen">
        <Loading />
      </Shell>
    );
  }
  const code = state.error instanceof ApiRequestError ? state.error.code : "";
  if (code === "not_found") return <NotFoundPage />;
  const signedOut = code === "not_logged_in";
  return <Shell visitor={signedOut ? null : undefined}>{signedOut ? <SignedOut /> : <LoadError message={errorMessage(state.error)} />}</Shell>;
}

/** What to say when a change in the kitchen failed. */
export function kitchenError(error: unknown): string {
  return error instanceof ApiRequestError && error.code === "not_found" ? t("kitchen.gone") : errorMessage(error);
}

/** Calendar, Shopping with the number of rows still to buy, and Recipes. Below them, on every kitchen page, who wants to share. */
export function KitchenTabs({ current, atPage = true }: { current: "calendar" | "shopping" | "recipes"; /** False on a page below the tab's own. */ atPage?: boolean }) {
  const { state, days } = useKitchen();
  const count = state.status === "ready" ? kitchenSections(state.data, days).toBuy.length : 0;
  const mark = (tab: typeof current) => (tab === current ? (atPage ? "page" : "true") : undefined);
  return (
    <>
      <nav className="hd-tabs hd-tabs--kitchen on-ground" aria-label={t("kitchen.tabs")}>
        <Link to="/calendar" className="hd-tab" aria-current={mark("calendar")}>
          {t("calendar.title")}
        </Link>
        <Link to="/shopping" className="hd-tab" aria-current={mark("shopping")}>
          {count > 0 ? t("tabs.shoppingCount", { count }) : t("tabs.shopping")}
        </Link>
        <Link to="/recipes" className="hd-tab" aria-current={mark("recipes")}>
          {t("recipes.title")}
        </Link>
      </nav>
      {state.status === "ready" ? state.data.invitedBy.map((person) => <Invitation key={person.id} from={person} />) : null}
    </>
  );
}

/** "Anna wants to share a kitchen with you." */
function Invitation({ from }: { from: PersonRef }) {
  const { change, offline } = useKitchen();
  const toast = useToast();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);

  async function answer(method: "PUT" | "DELETE") {
    const joining = method === "PUT";
    setBusy(true);
    try {
      await change(apiPath`/sharing/invited-by/${from.id}`, method, joining ? {} : undefined);
      if (joining) {
        toast(t("sharing.joined", { name: from.name }));
        navigate("/shopping");
      }
    } catch (error) {
      toast(kitchenError(error), "error");
      setBusy(false);
    }
  }

  return (
    <section className="hd-welcome hd-invitation">
      <h2 className="hd-welcome-title">{t("sharing.wants", { name: from.name })}</h2>
      <p>{t("sharing.wantsBody")}</p>
      <div className="hd-actions">
        <button type="button" className="hd-btn hd-btn--primary" aria-label={t("sharing.joinName", { name: from.name })} disabled={busy || offline} onClick={() => void answer("PUT")}>
          {t("sharing.join")}
        </button>
        <button type="button" className="hd-btn hd-btn--text" disabled={busy || offline} onClick={() => void answer("DELETE")}>
          {t("sharing.noThanks")}
        </button>
      </div>
    </section>
  );
}
