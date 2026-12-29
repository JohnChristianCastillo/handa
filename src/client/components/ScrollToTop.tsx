import { useLayoutEffect, useRef } from "react";
import { useLocation, useNavigationType } from "react-router";

/** The two tabs of a party are one page. */
const pageOf = (pathname: string) => pathname.replace(/^(\/p\/[^/]+)\/shopping$/, "$1");

/**
 * A page opened from a link starts at the top: a known page is there at once, so
 * nothing else moves it up. With the back button the browser finds the old place.
 */
export function ScrollToTop() {
  const page = pageOf(useLocation().pathname);
  const back = useNavigationType() === "POP";
  const last = useRef(page);
  useLayoutEffect(() => {
    if (last.current === page) return;
    last.current = page;
    if (!back) window.scrollTo(0, 0);
  }, [page, back]);
  return null;
}
