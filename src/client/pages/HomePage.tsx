import { Link, Navigate, useLocation } from "react-router";
import type { MeResponse, MyParty } from "../../shared/api";
import { joinList, t } from "../i18n";
import { ApiRequestError } from "../lib/api";
import { formatWhen } from "../lib/dates";
import { errorMessage } from "../lib/errors";
import { useApiData } from "../lib/useApiData";
import { rememberedVisitor } from "../lib/visitor";
import { LoadError } from "../components/LoadError";
import { LazyFrontPage } from "../front/LazyFrontPage";
import { ConnectLine } from "./Google";
import { Loading, Shell, SignedOut } from "./Shell";

/** Your parties, or how to get in without a login: at `/`, and at `/parties` for people with Kitchen, whose home is their kitchen. */
export function HomePage() {
  const { state } = useApiData<MeResponse>("/api/me");
  const { pathname } = useLocation();

  if (state.status === "loading") {
    // From "/", people with Kitchen go on to their kitchen.
    return (
      <Shell area={pathname === "/" && rememberedVisitor()?.kitchen ? "kitchen" : "parties"} atHome>
        <Loading />
      </Shell>
    );
  }
  if (state.status === "error") {
    const signedOut = state.error instanceof ApiRequestError && state.error.code === "not_logged_in";
    if (signedOut && pathname === "/") return <LazyFrontPage visitor={null} />;
    return <Shell visitor={signedOut ? null : undefined}>{signedOut ? <SignedOut /> : <LoadError message={errorMessage(state.error)} />}</Shell>;
  }

  const { google, kitchen, upcoming, earlier, now } = state.data;
  if (kitchen !== (pathname !== "/")) return <Navigate to={kitchen ? "/calendar" : "/"} replace />;
  return (
    <Shell visitor={state.data} area="parties" atHome>
      <h1 className="hd-title on-ground">{t("home.title")}</h1>
      {google.available && !google.email ? <ConnectLine /> : null}
      {upcoming.length === 0 ? <p className="hd-lead on-ground">{t("home.none")}</p> : null}
      <ul className="hd-party-list">
        {upcoming.map((party) => (
          <li key={party.id}>
            {/* Each party in its own theme's colours. */}
            <Link to={`/p/${party.id}`} className="hd-party-tray" data-theme={party.theme}>
              <h2 className="hd-party-name">{party.name}</h2>
              <p>{formatWhen(party.startsAt, now)}</p>
              <p className="hd-party-making">{making(party)}</p>
            </Link>
          </li>
        ))}
      </ul>
      {earlier.length > 0 ? (
        <section className="hd-earlier on-ground">
          <h2 className="hd-heading">{t("home.earlier")}</h2>
          <ul>
            {earlier.map((party) => (
              <li key={party.id}>
                <Link to={`/p/${party.id}`}>{party.name}</Link>
                <span className="hd-muted">
                  {formatWhen(party.startsAt, now)}
                  {party.myDishes.length > 0 ? `. ${t("home.madeEarlier", { dishes: dishNames(party) })}.` : ""}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </Shell>
  );
}

function dishNames(party: MyParty): string {
  return joinList(party.myDishes.map((dish) => dish.name));
}

function making(party: MyParty): string {
  return party.myDishes.length > 0 ? t("home.making", { dishes: dishNames(party) }) : t("home.notMaking");
}
