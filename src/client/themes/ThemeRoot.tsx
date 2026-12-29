import { useLayoutEffect, useRef, type ReactNode } from "react";
import { getTheme } from "./index";

/** The art beside the title; the other pages show only the ground. */
export type Art = "party" | "kitchen";

interface ThemeRootProps {
  theme: string | null | undefined;
  art?: Art | undefined;
  children: ReactNode;
}

/**
 * The first card on the page. The ground begins there: see ground.css. An
 * invitation comes above the page title, so it does not count: the title would
 * end up on the leaf.
 */
const FIRST_CARD = ".hd-course, .hd-admin-section, .hd-tray, .hd-panel, .hd-party-tray, .hd-welcome:not(.hd-invitation), .hd-account";

// Applies a theme to <html> and lays its ground behind the content.
export function ThemeRoot({ theme: themeId, art, children }: ThemeRootProps) {
  const theme = getTheme(themeId);
  const ground = useRef<HTMLDivElement>(null);
  const app = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const root = document.documentElement;
    root.dataset["theme"] = theme;
    // The browser's address bar takes the theme's solid ground colour.
    const color = getComputedStyle(root).getPropertyValue("--hd-ground-color").trim();
    if (color) document.querySelector('meta[name="theme-color"]')?.setAttribute("content", color);
  }, [theme]);

  // Measured again after every render and whenever the page changes height (fonts, photos, opened parts).
  useLayoutEffect(() => {
    const content = app.current;
    if (!content) return;
    function measure() {
      if (!content) return;
      const card = content.querySelector(FIRST_CARD);
      ground.current?.toggleAttribute("data-plain", !card);
      // Without art a kitchen look needs more room above the cards, for the edge of its worktop.
      for (const old of content.querySelectorAll("[data-first]")) if (old !== card) old.removeAttribute("data-first");
      if (!card) return;
      if (!art) card.setAttribute("data-first", "");
      const top = card.getBoundingClientRect().top - content.getBoundingClientRect().top;
      ground.current?.style.setProperty("--hd-horizon", `${Math.round(top)}px`);
    }
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(content);
    return () => observer.disconnect();
  });

  return (
    <div className="hd-theme">
      <div className="hd-ground" aria-hidden="true" data-low={art === "party" ? undefined : ""} ref={ground}>
        <div className="hd-ground-rest">
          <div className="hd-ground-pic" />
        </div>
        {art ? <div className="hd-ground-art" data-art={art} /> : null}
      </div>
      <div className="hd-app" ref={app}>
        {children}
      </div>
    </div>
  );
}
