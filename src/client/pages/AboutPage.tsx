import type { MeResponse } from "../../shared/api";
import { LazyFrontPage } from "../front/LazyFrontPage";
import { ApiRequestError } from "../lib/api";
import { useApiData } from "../lib/useApiData";
import { Loading, Shell } from "./Shell";

/** `/about`: the front page for everyone, also for people who are logged in and never see it at "/". */
export function AboutPage() {
  const { state } = useApiData<MeResponse>("/api/me");
  if (state.status === "loading") {
    return (
      <Shell>
        <Loading />
      </Shell>
    );
  }
  if (state.status === "ready") return <LazyFrontPage visitor={state.data} />;
  const signedOut = state.error instanceof ApiRequestError && state.error.code === "not_logged_in";
  return <LazyFrontPage visitor={signedOut ? null : undefined} />;
}
