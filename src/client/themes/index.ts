import { THEMES, type Theme } from "../../shared/rules";
import "./shared.css";
import "./everyday/theme.css";
import "./stilllife/theme.css";
import "./laidtable/theme.css";
import "./traditional/theme.css";
import "./fiesta/theme.css";
import "./christmas/theme.css";
import "./newyear/theme.css";
import "./balloons/theme.css";
import "./cake/theme.css";
import "./flowers/theme.css";
import "./ground.css";

/** The look of Kitchen, Admin and every page that is not a party. */
export const DEFAULT_THEME: Theme = "everyday";

/** Themes whose party page is one column: the painting takes the other one, or plates fill the width. */
const ONE_COLUMN: readonly Theme[] = ["stilllife", "laidtable"];

export function getTheme(id: string | null | undefined): Theme {
  return THEMES.find((theme) => theme === id) ?? DEFAULT_THEME;
}

export function hasColumns(id: Theme): boolean {
  return !ONE_COLUMN.includes(id);
}
