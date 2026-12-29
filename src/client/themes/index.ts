import { KITCHEN_THEMES, THEMES, type KitchenTheme, type Theme } from "../../shared/rules";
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
import "./classic/theme.css";
import "./rustic/theme.css";
import "./lola/theme.css";
import "./bistro/theme.css";
import "./recipebox/theme.css";
import "./ground.css";

/** Every look a page can have: a party's theme or a kitchen's. */
export type Look = Theme | KitchenTheme;

/** The look of Admin and every other page that is not a party, and of a kitchen until someone picks another. */
export const DEFAULT_THEME: Theme = "everyday";

/** Themes whose party page is one column: the painting takes the other one, or plates fill the width. */
const ONE_COLUMN: readonly Look[] = ["stilllife", "laidtable"];

export function getTheme(id: string | null | undefined): Look {
  return [...THEMES, ...KITCHEN_THEMES].find((theme) => theme === id) ?? DEFAULT_THEME;
}

export function hasColumns(id: Look): boolean {
  return !ONE_COLUMN.includes(id);
}
