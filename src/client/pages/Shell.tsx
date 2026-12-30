import { useEffect, type ReactNode } from "react";
import { Link } from "react-router";
import type { LoginOptionsResponse, MeResponse, Visitor } from "../../shared/api";
import { AreaBar } from "../components/AreaBar";
import { GoogleButton } from "../components/GoogleButton";
import { LoadingText } from "../components/LoadingText";
import { t } from "../i18n";
import { useApiData } from "../lib/useApiData";
import { areasOf, kitchenThemeFor, rememberedVisitor, rememberVisitor, type Area } from "../lib/visitor";
import { ThemeRoot, type Art } from "../themes/ThemeRoot";

interface ShellProps {
  /** A party's theme. The kitchen has the look its visitor picked, other pages the standard one. */
  theme?: string | undefined;
  /** The art beside the title. */
  art?: Art;
  /**
   * The logged-in person and their areas. Null: nobody, or nothing to show for
   * them. Left out while that is not known: then the last known header stays.
   */
  visitor?: Visitor | null | undefined;
  /** The area this page is in. */
  area?: Area;
  /** Leave out the link to your parties (on that page itself). */
  atHome?: boolean;
  /** This is the account page. */
  atAccount?: boolean;
  children: ReactNode;
}

/**
 * A participant page: header, content, footer, in the party's theme. People with
 * more than one area get the area switch; the others their name and two links.
 */
export function Shell({ theme, art, visitor, area, atHome, atAccount, children }: ShellProps) {
  useEffect(() => {
    if (visitor !== undefined) rememberVisitor(visitor);
  }, [visitor]);
  const known = visitor === undefined ? rememberedVisitor() : visitor;
  return (
    <ThemeRoot theme={area === "kitchen" ? kitchenThemeFor(known) : theme} art={art}>
      <div className="hd-page">
        {known && areasOf(known).length > 1 ? (
          <AreaBar visitor={known} current={area} atAccount={atAccount} />
        ) : (
          <header className="hd-header on-ground">
            <Link to="/" className="hd-wordmark">
              {t("app.name")}
            </Link>
            {known ? (
              <span className="hd-header-links">
                <span>{t("header.hi", { name: known.me.name })}</span>
                {atHome ? null : <Link to="/">{t("header.yourParties")}</Link>}
                {atAccount ? null : <Link to="/account">{t("header.account")}</Link>}
              </span>
            ) : null}
          </header>
        )}
        <main>{children}</main>
        <footer className="hd-footer on-ground">
          <Link to="/about">{t("footer.about")}</Link>
          <Link to="/privacy">{t("footer.privacy")}</Link>
          {theme === "stilllife" ? <span>{t("footer.painting")}</span> : null}
        </footer>
      </div>
    </ThemeRoot>
  );
}

/**
 * A page that also opens without a login (privacy, messages). It looks up who is
 * here only for the area switch; everyone else sees just the wordmark.
 */
export function OpenShell({ children }: { children: ReactNode }) {
  const { state } = useApiData<MeResponse>("/api/me");
  const found = state.status === "ready" && areasOf(state.data).length > 1 ? state.data : null;
  return <Shell visitor={state.status === "loading" ? undefined : found}>{children}</Shell>;
}

/** Loading text on the ground. */
export function Loading() {
  return <LoadingText className="hd-loading on-ground" />;
}

/** Title and a few lines on the ground: signed out, not found, link problems. */
export function Message({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="hd-message on-ground">
      <h1 className="hd-title">{title}</h1>
      {children}
    </div>
  );
}

/** Signed out: what Handa is for, "Continue with Google" when it is on, then the personal link. */
export function SignedOut() {
  const { state } = useApiData<LoginOptionsResponse>("/api/login-options");
  const google = state.status === "ready" && state.data.google;
  return (
    <Message title={t("signedOut.title")}>
      <p className="hd-lead">{t("signedOut.about")}</p>
      {google ? (
        <div className="hd-actions hd-signed-out-google">
          <GoogleButton purpose="login" />
        </div>
      ) : null}
      <p>{google ? t("signedOut.linkAfterGoogle") : t("signedOut.link")}</p>
    </Message>
  );
}
