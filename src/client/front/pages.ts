/// <reference types="vite/types/importMeta.d.ts" />
import type { KitchenTheme, Theme } from "../../shared/rules";
import type { StringKey } from "../i18n";

/** The pictures `npm run front-screens` made, by name. */
const files = import.meta.glob<string>("./screens/**/*.webp", { eager: true, query: "?url", import: "default" });

export interface FrontScreen {
  src: string;
  /** The same picture at twice the size, for large and sharp screens. */
  large: string;
  /** Shown below the ring while this screen is in front. */
  name: StringKey;
}

export interface FrontPageContent {
  theme: Theme;
  screens: FrontScreen[];
}

const screen = (file: string, name: StringKey): FrontScreen => ({
  src: files[`./screens/${file}.webp`] ?? "",
  large: files[`./screens/large/${file}.webp`] ?? "",
  name,
});

/** Every party theme once, in the order of the scroll. */
export const FRONT_THEMES: readonly Theme[] = ["everyday", "newyear", "balloons", "cake", "flowers", "fiesta", "traditional", "laidtable", "stilllife", "christmas"];

const FRONT_KITCHENS: readonly Exclude<KitchenTheme, "everyday">[] = ["classic", "rustic", "lola", "bistro", "recipebox"];

/** One page per theme, then one for the kitchen. */
export const FRONT_PAGES: readonly FrontPageContent[] = [
  ...FRONT_THEMES.map((theme) => ({
    theme,
    screens: [
      screen(`${theme}-party`, "front.screen.party"),
      screen(`${theme}-dishes`, "front.screen.dishes"),
      screen(`${theme}-dish`, "front.screen.dish"),
      screen(`${theme}-shopping`, "front.screen.shopping"),
    ],
  })),
  { theme: "everyday", screens: FRONT_KITCHENS.map((look) => screen(`kitchen-${look}`, `theme.${look}`)) },
];
