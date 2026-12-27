import type { ReactNode } from "react";
import { Link } from "react-router";
import type { LoginOptionsResponse, PersonRef } from "../../shared/api";
import { GoogleButton } from "../components/GoogleButton";
import { t } from "../i18n";
import { useApiData } from "../lib/useApiData";
import { ThemeRoot } from "../themes/ThemeRoot";

interface ShellProps {
  theme?: string | undefined;
  /** The logged-in person, for "Hi {name}." and the way back to their parties. */
  me?: PersonRef | undefined;
  /** Leave out the link to your parties (on that page itself). */
  atHome?: boolean;
  /** Leave out the link to the account page (on that page itself). */
  atAccount?: boolean;
  children: ReactNode;
}

/** A participant page: header, content, footer, in the party's theme. */
export function Shell({ theme, me, atHome, atAccount, children }: ShellProps) {
  return (
    <ThemeRoot theme={theme}>
      <div className="hd-page">
        <header className="hd-header on-ground">
          <Link to="/" className="hd-wordmark">
            {t("app.name")}
          </Link>
          {me ? (
            <span className="hd-header-links">
              <span>{t("header.hi", { name: me.name })}</span>
              {atHome ? null : <Link to="/">{t("header.yourParties")}</Link>}
              {atAccount ? null : <Link to="/account">{t("header.account")}</Link>}
            </span>
          ) : null}
        </header>
        <main>{children}</main>
        <footer className="hd-footer on-ground">
          <Link to="/privacy">{t("footer.privacy")}</Link>
        </footer>
      </div>
    </ThemeRoot>
  );
}

/** Loading text on the ground. */
export function Loading() {
  return <p className="hd-loading on-ground">{t("common.loading")}</p>;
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
