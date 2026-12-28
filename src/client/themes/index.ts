import type { ComponentType } from "react";
import type { Theme as ThemeId } from "../../shared/rules";
import "./shared.css";
import "./everyday/theme.css";
import "./christmas/theme.css";
import { ChristmasDecoration } from "./christmas/Decoration";
import "./newyear/theme.css";
import { NewYearDecoration } from "./newyear/Decoration";

export type { ThemeId };

export interface Theme {
  /** Must be listed in THEMES (src/shared/rules.ts) so the API accepts it. */
  id: ThemeId;
  /** Rendered once behind the app content, if the theme has one. */
  Decoration?: ComponentType;
}

/**
 * Themes with their own CSS. A party with a theme that is not listed here yet
 * shows in Everyday.
 */
export const THEMES: readonly Theme[] = [
  { id: "everyday" },
  { id: "christmas", Decoration: ChristmasDecoration },
  { id: "newyear", Decoration: NewYearDecoration },
];

export const DEFAULT_THEME: ThemeId = "everyday";

export function getTheme(id: string | null | undefined): Theme {
  return THEMES.find((theme) => theme.id === id) ?? (THEMES[0] as Theme);
}
