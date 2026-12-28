import { useState } from "react";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router";
import type { MeResponse, MyEmailStatus } from "../../shared/api";
import { t } from "../i18n";
import { ApiRequestError } from "../lib/api";
import { errorMessage } from "../lib/errors";
import { useApiData } from "../lib/useApiData";
import { GoogleButton } from "../components/GoogleButton";
import { LoadError } from "../components/LoadError";
import { Loading, OpenShell, Shell, SignedOut } from "./Shell";

/** Only a path on this site: `/` or a party. Anything else goes home. */
export function safeNext(value: string | null): string {
  return value && /^\/(p\/[A-Za-z0-9_-]+)?$/.test(value) ? value : "/";
}

/** `/welcome?next=…`: after opening a personal link on a new device, offer Google first. */
export function WelcomePage() {
  const { state } = useApiData<MeResponse>("/api/me");
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const next = safeNext(params.get("next"));

  if (state.status === "loading") {
    return (
      <Shell>
        <Loading />
      </Shell>
    );
  }
  if (state.status === "error") {
    const signedOut = state.error instanceof ApiRequestError && state.error.code === "not_logged_in";
    return <Shell visitor={signedOut ? null : undefined}>{signedOut ? <SignedOut /> : <LoadError message={errorMessage(state.error)} />}</Shell>;
  }

  const { me } = state.data;
  return (
    <Shell visitor={state.data}>
      <section className="hd-welcome">
        <h1 className="hd-welcome-title">{t("welcome.title", { name: me.name })}</h1>
        <p>{t("welcome.about")}</p>
        <div className="hd-actions">
          <GoogleButton purpose="connect" />
          <button type="button" className="hd-btn hd-btn--text" onClick={() => navigate(next, { replace: true })}>
            {t("welcome.notNow")}
          </button>
        </div>
        <p className="hd-welcome-help">
          {t("welcome.help")} <Link to="/privacy">{t("footer.privacy")}</Link>
        </p>
      </section>
    </Shell>
  );
}

/** `/connected?next=…`: right after connecting, which confirmation email to expect. Goes straight on when there is none. */
export function ConnectedPage() {
  const { state } = useApiData<MyEmailStatus>("/api/me/email-status");
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const next = safeNext(params.get("next"));

  if (state.status === "loading") {
    return (
      <Shell>
        <Loading />
      </Shell>
    );
  }
  const { status, email } = state.status === "ready" ? state.data : { status: null, email: null };
  if (!email || (status !== "waiting" && status !== "coming")) return <Navigate to={next} replace />;
  return (
    <OpenShell>
      <section className="hd-welcome">
        <h1 className="hd-welcome-title">{t("connected.title")}</h1>
        <p>{t(`emails.${status}`, { email })}</p>
        <div className="hd-actions">
          <button type="button" className="hd-btn hd-btn--primary" onClick={() => navigate(next, { replace: true })}>
            {t("connected.continue")}
          </button>
        </div>
      </section>
    </OpenShell>
  );
}

const HIDE_CONNECT_KEY = "handa.hideConnectGoogle";
/** Hidden for this visit, for when the browser keeps nothing. */
let hiddenThisVisit = false;

function readHidden(): boolean {
  try {
    return window.localStorage.getItem(HIDE_CONNECT_KEY) === "1" || hiddenThisVisit;
  } catch {
    return hiddenThisVisit;
  }
}

function saveHidden() {
  hiddenThisVisit = true;
  try {
    window.localStorage.setItem(HIDE_CONNECT_KEY, "1");
  } catch {
    // Storage is unavailable: hidden until the page is closed.
  }
}

/** One quiet line on Your parties for people who still use their link; hidden on this device once dismissed. */
export function ConnectLine() {
  const [hidden, setHidden] = useState(readHidden);
  if (hidden) return null;
  return (
    <p className="hd-connect-line on-ground">
      <a href="/auth/google/start?for=connect">{t("connect.line")}</a>
      <button
        type="button"
        className="hd-btn hd-btn--text"
        onClick={() => {
          saveHidden();
          setHidden(true);
        }}
      >
        {t("connect.hide")}
      </button>
    </p>
  );
}
