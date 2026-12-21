import { useLayoutEffect, type ReactNode } from "react";
import { getTheme } from "./index";

interface ThemeRootProps {
  theme: string | null | undefined;
  children: ReactNode;
}

// Applies a theme to <html> and renders its decoration behind the content.
export function ThemeRoot({ theme: themeId, children }: ThemeRootProps) {
  const theme = getTheme(themeId);

  useLayoutEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = theme.id;
    // The browser's address bar takes the theme's solid ground colour.
    const ground = getComputedStyle(root).getPropertyValue("--hd-ground-color").trim();
    if (ground) document.querySelector('meta[name="theme-color"]')?.setAttribute("content", ground);
  }, [theme.id]);

  const Decoration = theme.Decoration;
  return (
    <>
      <div className="hd-ground" aria-hidden="true">
        {Decoration ? <Decoration /> : null}
      </div>
      <div className="hd-app">{children}</div>
    </>
  );
}
