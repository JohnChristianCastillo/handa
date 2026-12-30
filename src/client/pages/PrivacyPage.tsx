import { t } from "../i18n";
import { OpenShell } from "./Shell";

/** `/privacy`: public, readable without logging in. Google asks for it before the app can be published. */
export function PrivacyPage() {
  return (
    <OpenShell>
      <article className="hd-message hd-prose on-ground">
        <h1 className="hd-title">{t("privacy.title")}</h1>
        <p className="hd-lead">{t("privacy.about")}</p>

        <h2 className="hd-subheading">{t("privacy.storedTitle")}</h2>
        <ul>
          <li>{t("privacy.storedName")}</li>
          <li>{t("privacy.storedParty")}</li>
          <li>{t("privacy.storedRecipes")}</li>
          <li>{t("privacy.storedKitchen")}</li>
          <li>{t("privacy.storedDevice")}</li>
          <li>{t("privacy.storedLogin")}</li>
          <li>{t("privacy.storedGoogle")}</li>
        </ul>

        <h2 className="hd-subheading">{t("privacy.recipesTitle")}</h2>
        <p>{t("privacy.kitchenWho")}</p>
        <p>{t("privacy.recipesWho")}</p>
        <p>{t("privacy.recipesDownload")}</p>

        <h2 className="hd-subheading">{t("privacy.whyTitle")}</h2>
        <p>{t("privacy.why")}</p>

        <h2 className="hd-subheading">{t("privacy.notTitle")}</h2>
        <p>{t("privacy.not")}</p>

        <h2 className="hd-subheading">{t("privacy.removeTitle")}</h2>
        <p>
          {t("privacy.remove")} <a href="https://johnchristiancastillo.com">{t("privacy.site")}</a>.
        </p>
      </article>
    </OpenShell>
  );
}
