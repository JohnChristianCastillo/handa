import { lazy, Suspense } from "react";
import type { Visitor } from "../../shared/api";
import { Shell } from "../pages/Shell";

/** Its own file, with its own styles: only who opens it loads it. */
const FrontPage = lazy(() => import("./FrontPage"));

/** The front page, with an empty page while its file loads. `visitor` as in Shell. */
export function LazyFrontPage({ visitor }: { visitor: Visitor | null | undefined }) {
  return (
    <Suspense fallback={<Shell visitor={visitor}>{null}</Shell>}>
      <FrontPage loggedIn={Boolean(visitor)} />
    </Suspense>
  );
}
