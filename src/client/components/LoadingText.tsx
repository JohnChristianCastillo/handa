import { useEffect, useState } from "react";
import { t } from "../i18n";

const WAIT_MS = 200;

/** "Loading…", but only once it takes a while: a quick answer would make it flash. Its place is there from the start. */
export function LoadingText({ className, role }: { className?: string; role?: "status" }) {
  const [late, setLate] = useState(false);
  useEffect(() => {
    const id = window.setTimeout(() => setLate(true), WAIT_MS);
    return () => window.clearTimeout(id);
  }, []);
  return (
    <p className={className} role={role}>
      {late ? t("common.loading") : "\u00a0"}
    </p>
  );
}
