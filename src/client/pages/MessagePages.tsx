import { Link } from "react-router";
import { t } from "../i18n";
import { Message, Shell } from "./Shell";

export function LinkInvalidPage() {
  return (
    <Shell>
      <Message title={t("message.linkInvalidTitle")}>
        <p>{t("message.linkInvalid")}</p>
      </Message>
    </Shell>
  );
}

export function TooManyTriesPage() {
  return (
    <Shell>
      <Message title={t("message.tooManyTitle")}>
        <p>{t("message.tooMany")}</p>
      </Message>
    </Shell>
  );
}

export function NotFoundPage() {
  return (
    <Shell>
      <Message title={t("message.notFoundTitle")}>
        <p>{t("message.notFound")}</p>
        <p>
          <Link to="/">{t("message.home")}</Link>
        </p>
      </Message>
    </Shell>
  );
}
