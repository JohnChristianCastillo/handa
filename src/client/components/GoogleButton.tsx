import { t } from "../i18n";

/**
 * "Continue with Google": a full page load, so the server can send the browser
 * on to Google. Google's "G" is a file of the app; nothing loads from Google
 * until the button is tapped.
 */
export function GoogleButton({ purpose }: { purpose: "login" | "connect" }) {
  return (
    <a className="hd-btn hd-btn--google" href={`/auth/google/start?for=${purpose}`}>
      <img src="/google-g.svg" alt="" className="hd-google-g" />
      {t("google.continue")}
    </a>
  );
}
