import { useEffect, useState, type ReactNode } from "react";
import { NavLink } from "react-router";
import type { AdminOpenAsMeResponse, MeResponse } from "../../shared/api";
import { t } from "../i18n";
import { api } from "../lib/api";
import { errorMessage } from "../lib/errors";
import { useApiData } from "../lib/useApiData";
import { rememberedVisitor, rememberVisitor } from "../lib/visitor";
import { AreaBar } from "../components/AreaBar";
import { useToast } from "../components/Toast";
import { ThemeRoot } from "../themes/ThemeRoot";

/** Admin pages: always Everyday, plain lists, no trays. */
export function AdminShell({ children }: { children: ReactNode }) {
  // The Handa login of this browser, which is apart from the admin login.
  const { state } = useApiData<MeResponse>("/api/me");
  const answer = state.status === "ready" ? state.data : null;
  useEffect(() => {
    if (answer) rememberVisitor(answer);
  }, [answer]);
  // Coming here is a full page load. Until the answer decides, the header stays as it was.
  const known = state.status === "loading" ? rememberedVisitor() : answer;
  const visitor = known?.isAdmin ? known : null;
  return (
    <ThemeRoot theme="everyday">
      <div className="hd-page hd-admin">
        {visitor ? <AreaBar visitor={visitor} current="admin" /> : <NoLoginBar ready={state.status !== "loading"} />}
        <nav className="hd-tabs on-ground" aria-label={t("admin.title")}>
          <NavLink to="/admin" end className="hd-tab">
            {t("admin.parties")}
          </NavLink>
          <NavLink to="/admin/people" className="hd-tab">
            {t("admin.people")}
          </NavLink>
        </nav>
        <main>{children}</main>
      </div>
    </ThemeRoot>
  );
}

/** The header while this browser is not logged in to Handa as an admin: "Open as me" in place of the other areas. */
function NoLoginBar({ ready }: { ready: boolean }) {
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
    <header className="hd-bar on-ground">
      <span className="hd-wordmark">{t("app.name")}</span>
      <span className="hd-areas">
        <a href="/admin" className="hd-area" aria-current="true">
          {t("nav.admin")}
        </a>
      </span>
      {ready ? (
        <button type="button" className="hd-btn hd-btn--quiet" disabled={busy} onClick={openAsMe}>
          {t("admin.openAsMe")}
        </button>
      ) : null}
    </header>
  );
}
