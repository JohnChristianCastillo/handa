import { Link } from "react-router";
import { t } from "../i18n";
import { useStoredKitchen } from "../lib/theKitchen";

/** A page that could not load: the reason and a way to try again. */
export function LoadError({ message }: { message: string }) {
  // Without signal, the one page that still works.
  const toList = useStoredKitchen() && message === t("error.network");
  return (
    <div className="hd-message on-ground" role="alert">
      <h1 className="hd-title">{t("error.load")}</h1>
      <p>{message}</p>
      <button type="button" className="hd-btn hd-btn--quiet" onClick={() => window.location.reload()}>
        {t("common.tryAgain")}
      </button>
      {toList ? (
        <p>
          <Link to="/shopping">{t("kitchen.toStoredList")}</Link>
        </p>
      ) : null}
    </div>
  );
}
