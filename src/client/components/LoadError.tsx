import { t } from "../i18n";

/** A page that could not load: the reason and a way to try again. */
export function LoadError({ message }: { message: string }) {
  return (
    <div className="hd-message on-ground" role="alert">
      <h1 className="hd-title">{t("error.load")}</h1>
      <p>{message}</p>
      <button type="button" className="hd-btn hd-btn--quiet" onClick={() => window.location.reload()}>
        {t("common.tryAgain")}
      </button>
    </div>
  );
}
