import type { ReactNode } from "react";
import { Link } from "react-router";
import type { PersonRef } from "../../shared/api";
import { t } from "../i18n";
import { ThemeRoot } from "../themes/ThemeRoot";

interface ShellProps {
  theme?: string | undefined;
  /** The logged-in person, for "Hi {name}." and the way back to their parties. */
  me?: PersonRef | undefined;
  /** Leave out the link to your parties (on that page itself). */
  atHome?: boolean;
  children: ReactNode;
}

/** A participant page: header, content, footer, in the party's theme. */
export function Shell({ theme, me, atHome, children }: ShellProps) {
  return (
    <ThemeRoot theme={theme}>
      <div className="hd-page">
        <header className="hd-header on-ground">
          <Link to="/" className="hd-wordmark">
            {t("app.name")}
          </Link>
          {me ? (
            <span>
              {t("header.hi", { name: me.name })}
              {atHome ? null : (
                <>
                  {" "}
                  <Link to="/">{t("header.yourParties")}</Link>
                </>
              )}
            </span>
          ) : null}
        </header>
        <main>{children}</main>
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

export function SignedOut() {
  return (
    <Message title={t("signedOut.title")}>
      <p className="hd-lead">{t("signedOut.about")}</p>
      <p>{t("signedOut.link")}</p>
    </Message>
  );
}
