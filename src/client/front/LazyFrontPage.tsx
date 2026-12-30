import { lazy, Suspense } from "react";
import type { Visitor } from "../../shared/api";
import { LoadError } from "../components/LoadError";
import { t } from "../i18n";
import { Shell } from "../pages/Shell";

/** No connection, or a new version since this page was opened: trying again loads the page anew. */
function NotLoaded() {
  return (
    <Shell>
      <LoadError message={t("error.network")} />
    </Shell>
  );
}

/** Its own file, with its own styles: only who opens it loads it. */
const FrontPage = lazy(() => import("./FrontPage").catch(() => ({ default: NotLoaded })));

/** The front page, with an empty page while its file loads. `visitor` as in Shell. */
export function LazyFrontPage({ visitor }: { visitor: Visitor | null | undefined }) {
  return (
    <Suspense fallback={<Shell visitor={visitor}>{null}</Shell>}>
      <FrontPage loggedIn={Boolean(visitor)} />
    </Suspense>
  );
}
