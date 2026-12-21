import { useState, type ReactNode } from "react";
import { NavLink } from "react-router";
import type { AdminOpenAsMeResponse } from "../../shared/api";
import { t } from "../i18n";
import { api } from "../lib/api";
import { errorMessage } from "../lib/errors";
import { useToast } from "../components/Toast";
import { ThemeRoot } from "../themes/ThemeRoot";

/** Admin pages: always Everyday, plain lists, no trays. */
export function AdminShell({ children }: { children: ReactNode }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);

  async function openAsMe() {
    setBusy(true);
    try {
      const { path } = await api<AdminOpenAsMeResponse>("/api/admin/open-as-me", { method: "POST" });
      // A full page load, so the new login cookie is used from the start.
      window.location.assign(path);
    } catch (error) {
      toast(errorMessage(error), "error");
      setBusy(false);
    }
  }

  return (
    <ThemeRoot theme="everyday">
      <div className="hd-page hd-admin">
        <header className="hd-header on-ground">
          <span className="hd-wordmark">{t("admin.title")}</span>
          <nav className="hd-admin-nav" aria-label={t("admin.title")}>
            <NavLink to="/admin" end>
              {t("admin.parties")}
            </NavLink>
            <NavLink to="/admin/people">{t("admin.people")}</NavLink>
            <button type="button" className="hd-btn hd-btn--quiet" disabled={busy} onClick={openAsMe}>
              {t("admin.openAsMe")}
            </button>
          </nav>
        </header>
        <main>{children}</main>
      </div>
    </ThemeRoot>
  );
}
