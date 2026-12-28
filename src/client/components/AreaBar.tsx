import type { ReactNode } from "react";
import { Link } from "react-router";
import type { Visitor } from "../../shared/api";
import { t } from "../i18n";
import { areaPath, areasOf, firstLetter, type Area } from "../lib/visitor";

interface GoProps {
  to: string;
  /** A full page load instead of a router link. */
  reload: boolean;
  className: string;
  "aria-current"?: "page" | "true" | undefined;
  "aria-label"?: string | undefined;
  children: ReactNode;
}

function Go({ to, reload, ...rest }: GoProps) {
  return reload ? <a href={to} {...rest} /> : <Link to={to} {...rest} />;
}

interface AreaBarProps {
  visitor: Visitor;
  /** The area this page is in; the account and privacy pages are in none. */
  current?: Area | undefined;
  atAccount?: boolean | undefined;
}

/**
 * The header of people with more than one area: wordmark, area switch, and the
 * plate that opens the account page. Going to or from Admin is always a full page
 * load: only then does Cloudflare Access ask for the admin login.
 */
export function AreaBar({ visitor, current, atAccount }: AreaBarProps) {
  const areas = areasOf(visitor);
  const fromAdmin = current === "admin";
  return (
    <header className={`hd-bar on-ground${areas.length > 2 ? " hd-bar--three" : ""}`}>
      <Go to={areaPath(areas[0]!, visitor)} reload={fromAdmin} className="hd-wordmark">
        {t("app.name")}
      </Go>
      <nav className="hd-areas" aria-label={t("nav.label")}>
        {areas.map((area) => (
          <Go
            key={area}
            to={areaPath(area, visitor)}
            reload={fromAdmin || area === "admin"}
            className="hd-area"
            aria-current={area === current ? "true" : undefined}
          >
            {t(`nav.${area}`)}
          </Go>
        ))}
      </nav>
      <Go
        to="/account"
        reload={fromAdmin}
        className="hd-me"
        aria-label={t("nav.account", { name: visitor.me.name })}
        aria-current={atAccount ? "page" : undefined}
      >
        <span className="hd-me-plate">{firstLetter(visitor.me.name)}</span>
        <span className="hd-me-name">{visitor.me.name}</span>
      </Go>
    </header>
  );
}
