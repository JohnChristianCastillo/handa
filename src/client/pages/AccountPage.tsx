import { useState } from "react";
import { useNavigate } from "react-router";
import type { MeResponse, MyEmailStatus } from "../../shared/api";
import { t } from "../i18n";
import { api, ApiRequestError } from "../lib/api";
import { errorMessage } from "../lib/errors";
import { useApiData } from "../lib/useApiData";
import { CheckboxField } from "../components/Field";
import { GoogleButton } from "../components/GoogleButton";
import { LoadError } from "../components/LoadError";
import { useToast } from "../components/Toast";
import { Loading, Shell, SignedOut } from "./Shell";

/** Which confirmation email to expect; nothing once the address is confirmed. Looks again when the tab is reopened. */
function ConfirmLine() {
  const { state } = useApiData<MyEmailStatus>("/api/me/email-status");
  if (state.status !== "ready") return null;
  const { status, email } = state.data;
  if (!email || (status !== "waiting" && status !== "coming")) return null;
  return <p className="hd-account-confirm">{t(`emails.${status}`, { email })}</p>;
}

/** `/account`: name, Google, log out. */
export function AccountPage() {
  const { state, setData } = useApiData<MeResponse>("/api/me");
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

  const data = state.data;
  const { me, isHost, google, emails, kitchen } = data;

  async function setEmails(on: boolean) {
    setBusy(true);
    try {
      await api<{ on: boolean }>("/api/me/emails", { method: "PUT", body: { on } });
      setData({ ...data, emails: { on } });
      toast(t("account.emailsSaved"));
    } catch (error) {
      toast(errorMessage(error), "error");
    } finally {
      setBusy(false);
    }
  }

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
    <Shell me={me} kitchen={kitchen} atAccount>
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
          {google.email ? (
            <div>
              <dt>{t("account.emails")}</dt>
              <dd>
                <CheckboxField
                  label={t("account.emailsOn")}
                  hint={t("account.emailsHint", { email: google.email })}
                  checked={emails.on}
                  disabled={busy}
                  onChange={(event) => void setEmails(event.target.checked)}
                />
                {emails.on ? <ConfirmLine /> : null}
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
      {isHost ? (
        // A full page load, not a router link: only then does Cloudflare Access ask for the admin login.
        <p className="on-ground">
          <a href="/admin" className="hd-tab">
            {t("account.admin")}
          </a>
        </p>
      ) : null}
    </Shell>
  );
}
