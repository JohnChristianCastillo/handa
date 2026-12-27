import { useState } from "react";
import { useNavigate } from "react-router";
import type { MeResponse } from "../../shared/api";
import { t } from "../i18n";
import { api, ApiRequestError } from "../lib/api";
import { errorMessage } from "../lib/errors";
import { useApiData } from "../lib/useApiData";
import { GoogleButton } from "../components/GoogleButton";
import { LoadError } from "../components/LoadError";
import { useToast } from "../components/Toast";
import { Loading, Shell, SignedOut } from "./Shell";

/** `/account`: name, Google, log out. */
export function AccountPage() {
  const { state } = useApiData<MeResponse>("/api/me");
  const navigate = useNavigate();
  const toast = useToast();
  const [busy, setBusy] = useState(false);

  if (state.status === "loading") {
    return (
      <Shell>
        <Loading />
      </Shell>
    );
  }
  if (state.status === "error") {
    const signedOut = state.error instanceof ApiRequestError && state.error.code === "not_logged_in";
    return <Shell>{signedOut ? <SignedOut /> : <LoadError message={errorMessage(state.error)} />}</Shell>;
  }

  const { me, google } = state.data;

  async function logOut() {
    setBusy(true);
    try {
      await api<void>("/api/logout", { method: "POST" });
      navigate("/", { replace: true });
    } catch (error) {
      toast(errorMessage(error), "error");
      setBusy(false);
    }
  }

  return (
    <Shell me={me} atAccount>
      <h1 className="hd-title on-ground">{t("account.title")}</h1>
      <section className="hd-account">
        <dl className="hd-account-list">
          <div>
            <dt>{t("account.name")}</dt>
            <dd>{me.name}</dd>
          </div>
          {google.available || google.email ? (
            <div>
              <dt>{t("account.google")}</dt>
              <dd>
                {google.email ? (
                  t("account.connectedAs", { email: google.email })
                ) : (
                  <>
                    <p>{t("account.connectHint")}</p>
                    <GoogleButton purpose="connect" />
                  </>
                )}
              </dd>
            </div>
          ) : null}
        </dl>
        <div className="hd-account-logout">
          <button type="button" className="hd-btn hd-btn--quiet" disabled={busy} onClick={() => void logOut()}>
            {t("account.logout")}
          </button>
          <p className="hd-account-hint">{google.email ? t("account.logoutGoogle") : t("account.logoutLink")}</p>
        </div>
      </section>
    </Shell>
  );
}
