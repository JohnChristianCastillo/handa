import { useState } from "react";
import { Link, useSearchParams } from "react-router";
import { api } from "../lib/api";
import { errorMessage } from "../lib/errors";
import { GoogleButton } from "../components/GoogleButton";
import { t, type StringKey } from "../i18n";
import { Message, OpenShell } from "./Shell";

export function LinkInvalidPage() {
  return (
    <OpenShell>
      <Message title={t("message.linkInvalidTitle")}>
        <p>{t("message.linkInvalid")}</p>
      </Message>
    </OpenShell>
  );
}

export function TooManyTriesPage() {
  return (
    <OpenShell>
      <Message title={t("message.tooManyTitle")}>
        <p>{t("message.tooMany")}</p>
      </Message>
    </OpenShell>
  );
}

/** The old link of someone who connected Google. */
export function LinkReplacedPage() {
  return (
    <OpenShell>
      <Message title={t("message.linkReplacedTitle")}>
        <p>{t("message.linkReplaced")}</p>
        <div className="hd-actions">
          <GoogleButton purpose="login" />
        </div>
      </Message>
    </OpenShell>
  );
}

export function NotConnectedPage() {
  return (
    <OpenShell>
      <Message title={t("message.notConnectedTitle")}>
        <p>{t("message.notConnected")}</p>
      </Message>
    </OpenShell>
  );
}

const GOOGLE_PROBLEMS: Record<string, { text: StringKey; retry: boolean }> = {
  cancelled: { text: "message.google.cancelled", retry: true },
  expired: { text: "message.google.expired", retry: true },
  unavailable: { text: "message.google.unavailable", retry: true },
  refused: { text: "message.google.refused", retry: true },
  "signed-out": { text: "message.google.signedOut", retry: false },
  taken: { text: "message.google.taken", retry: true },
  already: { text: "message.google.already", retry: false },
};

/** Where every failed Google attempt ends: what happened, and a way to try again. */
export function GoogleProblemPage() {
  const [params] = useSearchParams();
  const problem = GOOGLE_PROBLEMS[params.get("reason") ?? ""] ?? GOOGLE_PROBLEMS["expired"]!;
  const purpose = params.get("for") === "connect" ? "connect" : "login";
  return (
    <OpenShell>
      <Message title={t("message.googleTitle")}>
        <p>{t(problem.text)}</p>
        <p>
          {problem.retry ? (
            // A full page load: the server sends the browser on to Google.
            <a href={`/auth/google/start?for=${purpose}`}>{t("message.tryAgain")}</a>
          ) : (
            <Link to="/">{t("message.home")}</Link>
          )}
        </p>
      </Message>
    </OpenShell>
  );
}

export function NotFoundPage() {
  return (
    <OpenShell>
      <Message title={t("message.notFoundTitle")}>
        <p>{t("message.notFound")}</p>
        <p>
          <Link to="/">{t("message.home")}</Link>
        </p>
      </Message>
    </OpenShell>
  );
}

/**
 * `/stop-emails?t=...`, from the link in every email. Mail programs open links
 * by themselves, so only the button switches emails off.
 */
export function StopEmailsPage() {
  const [params] = useSearchParams();
  const [token] = useState(() => params.get("t") ?? "");
  const [state, setState] = useState<"ask" | "busy" | "done">("ask");
  const [error, setError] = useState<string | null>(null);

  async function stop() {
    setState("busy");
    try {
      await api<void>("/api/email-off", { method: "POST", body: { token } });
      setState("done");
      setError(null);
    } catch (failure) {
      setState("ask");
      setError(errorMessage(failure));
    }
  }

  if (!token) {
    return (
      <OpenShell>
        <Message title={t("stopEmails.title")}>
          <p>{t("stopEmails.invalid")}</p>
        </Message>
      </OpenShell>
    );
  }
  if (state === "done") {
    return (
      <OpenShell>
        <Message title={t("stopEmails.doneTitle")}>
          <p>{t("stopEmails.done")}</p>
        </Message>
      </OpenShell>
    );
  }
  return (
    <OpenShell>
      <Message title={t("stopEmails.title")}>
        <p>{t("stopEmails.body")}</p>
        {error ? (
          <p className="hd-form-error" role="alert">
            {error}
          </p>
        ) : null}
        <div className="hd-actions">
          <button type="button" className="hd-btn hd-btn--primary" disabled={state === "busy"} onClick={() => void stop()}>
            {t("stopEmails.button")}
          </button>
        </div>
      </Message>
    </OpenShell>
  );
}
