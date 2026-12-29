import { describe, expect, it } from "vitest";
import { SHARED_VARIABLES, THEME_VARIABLES } from "../src/client/themes/contract";
import balloonsCss from "../src/client/themes/balloons/theme.css?raw";
import cakeCss from "../src/client/themes/cake/theme.css?raw";
import christmasCss from "../src/client/themes/christmas/theme.css?raw";
import everydayCss from "../src/client/themes/everyday/theme.css?raw";
import fiestaCss from "../src/client/themes/fiesta/theme.css?raw";
import flowersCss from "../src/client/themes/flowers/theme.css?raw";
import laidtableCss from "../src/client/themes/laidtable/theme.css?raw";
import newyearCss from "../src/client/themes/newyear/theme.css?raw";
import stilllifeCss from "../src/client/themes/stilllife/theme.css?raw";
import traditionalCss from "../src/client/themes/traditional/theme.css?raw";
import classicCss from "../src/client/themes/classic/theme.css?raw";
import rusticCss from "../src/client/themes/rustic/theme.css?raw";
import lolaCss from "../src/client/themes/lola/theme.css?raw";
import bistroCss from "../src/client/themes/bistro/theme.css?raw";
import recipeboxCss from "../src/client/themes/recipebox/theme.css?raw";
import groundCss from "../src/client/themes/ground.css?raw";
import sharedCss from "../src/client/themes/shared.css?raw";
import stylesCss from "../src/client/styles.css?raw";
import { KITCHEN_THEMES, THEMES, type KitchenTheme, type Theme } from "../src/shared/rules";

const THEME_CSS: Record<Theme | KitchenTheme, string> = {
  everyday: everydayCss,
  stilllife: stilllifeCss,
  laidtable: laidtableCss,
  traditional: traditionalCss,
  fiesta: fiestaCss,
  christmas: christmasCss,
  newyear: newyearCss,
  balloons: balloonsCss,
  cake: cakeCss,
  flowers: flowersCss,
  classic: classicCss,
  rustic: rusticCss,
  lola: lolaCss,
  bistro: bistroCss,
  recipebox: recipeboxCss,
};

/** Reads the --hd-* declarations from the theme's [data-theme="<id>"] block. */
function themeVariables(id: string, css: string): Record<string, string> {
  const block = new RegExp(`\\[data-theme="${id}"\\]\\s*\\{([^}]*)\\}`).exec(css)?.[1];
  if (!block) throw new Error(`no [data-theme="${id}"] block`);
  const vars: Record<string, string> = {};
  for (const match of block.matchAll(/(--hd-[\w-]+)\s*:\s*([^;]+);/g)) {
    vars[match[1] as string] = (match[2] as string).trim();
  }
  return vars;
}

type Rgba = [number, number, number, number];

function parseColor(value: string): Rgba {
  const hex = /^#([0-9a-f]{6})$/i.exec(value)?.[1];
  if (hex) {
    return [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16)).concat(1) as Rgba;
  }
  const rgba = /^rgba?\(([^)]+)\)$/.exec(value)?.[1];
  if (rgba) {
    const [r = 0, g = 0, b = 0, a = 1] = rgba.split(",").map((part) => Number(part.trim()));
    return [r, g, b, a];
  }
  throw new Error(`unsupported colour ${value}`);
}

/** Composites a possibly transparent colour over an opaque one. */
function over(top: Rgba, bottom: Rgba): Rgba {
  const a = top[3];
  return [0, 1, 2].map((i) => (top[i] as number) * a + (bottom[i] as number) * (1 - a)).concat(1) as Rgba;
}

function luminance([r, g, b]: Rgba): number {
  const channel = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

function contrast(a: Rgba, b: Rgba): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

describe("theme ids", () => {
  it("has CSS for exactly the themes the API accepts", () => {
    expect(Object.keys(THEME_CSS)).toEqual([...new Set<string>([...THEMES, ...KITCHEN_THEMES])]);
  });

  it("shares only the standard look between parties and kitchens", () => {
    expect(KITCHEN_THEMES.filter((theme) => (THEMES as readonly string[]).includes(theme))).toEqual(["everyday"]);
  });
});

describe.each(Object.entries(THEME_CSS))("theme %s", (id, css) => {
  const vars = themeVariables(id, css);
  const ground = parseColor(vars["--hd-ground-color"] ?? "");
  const color = (name: string) => over(parseColor(vars[name] ?? ""), ground);

  it("defines every contract variable, and beside them only shared ones", () => {
    const names = Object.keys(vars);
    expect(names).toEqual(expect.arrayContaining([...THEME_VARIABLES]));
    const known = new Set<string>([...THEME_VARIABLES, ...SHARED_VARIABLES]);
    expect(names.filter((name) => !known.has(name))).toEqual([]);
  });

  it("styles nothing outside its own theme", () => {
    const rules = css.replace(/\/\*[\s\S]*?\*\//g, "").replace(/@font-face\s*\{[^}]*\}/g, "").replace(/@media[^{]*\{/g, "");
    const selectors = [...rules.matchAll(/([^{}]+)\{/g)].flatMap((match) => (match[1] as string).split(/,(?![^(]*\))/)).map((one) => one.trim());
    expect(selectors.length).toBeGreaterThan(1);
    for (const selector of selectors) expect(selector.startsWith(`[data-theme="${id}"]`), selector).toBe(true);
  });

  it.each([
    ["--hd-ink", "--hd-surface"],
    ["--hd-ink-muted", "--hd-surface"],
    ["--hd-on-ground", "--hd-ground-color"],
    ["--hd-on-ground-muted", "--hd-ground-color"],
    ["--hd-on-ground-strong", "--hd-ground-color"],
    ["--hd-link-on-ground", "--hd-ground-color"],
    ["--hd-primary-ink", "--hd-primary"],
    ["--hd-primary-ink", "--hd-primary-hover"],
    ["--hd-accent", "--hd-surface"],
    ["--hd-accent-ink", "--hd-accent"],
    ["--hd-ink", "--hd-field"],
    ["--hd-surface", "--hd-danger"],
    ["--hd-danger", "--hd-surface"],
    ["--hd-card-ink", "--hd-card"],
    ["--hd-mine-ink", "--hd-mine"],
    ["--hd-surface", "--hd-ink"],
    // Your own dish: its text on the green strip.
    ["--hd-ink", "--hd-mine-row"],
    ["--hd-ink-muted", "--hd-mine-row"],
    ["--hd-accent", "--hd-mine-row"],
  ])("has readable text: %s on %s", (fg, bg) => {
    expect(contrast(color(fg), color(bg))).toBeGreaterThanOrEqual(4.5);
  });

  it.each([
    ["--hd-input-line", "--hd-surface"],
    ["--hd-open-line", "--hd-surface"],
    ["--hd-ink-muted", "--hd-surface"], // an empty checkbox
  ])("has visible shapes: %s on %s", (fg, bg) => {
    expect(contrast(color(fg), color(bg))).toBeGreaterThanOrEqual(3);
  });

  // The halo ring sits between the element and the outline, so a light
  // outline on a light surface still shows if the halo is dark.
  it.each(["--hd-surface", "--hd-ground-color", "--hd-primary", "--hd-mine-row"])("has a visible focus indicator on %s", (bg) => {
    const best = Math.max(contrast(color("--hd-focus"), color(bg)), contrast(color("--hd-focus-halo"), color(bg)));
    expect(best).toBeGreaterThanOrEqual(3);
  });

  it("keeps the focus outline visible against its halo", () => {
    expect(contrast(color("--hd-focus"), color("--hd-focus-halo"))).toBeGreaterThanOrEqual(3);
  });
});

describe("the ground", () => {
  it("does not move by itself in any theme", () => {
    for (const css of [groundCss, ...Object.values(THEME_CSS)]) expect(css).not.toMatch(/@keyframes|\banimation|\btransition/);
  });

  it("can never be clicked", () => {
    expect(groundCss).toMatch(/\.hd-ground\s*\{[^}]*pointer-events: none;/);
  });
});

describe("shared tokens", () => {
  it("defines every shared variable on :root", () => {
    const block = /(?:^|\n):root\s*\{([^}]*)\}/.exec(sharedCss)?.[1] ?? "";
    const names = [...block.matchAll(/(--hd-[\w-]+)\s*:/g)].map((m) => m[1]);
    expect(names.sort()).toEqual([...SHARED_VARIABLES].sort());
  });

  it("leaves colours to the themes", () => {
    for (const name of THEME_VARIABLES) expect(sharedCss).not.toContain(`${name}:`);
  });
});

describe("component styles", () => {
  // Media query widths cannot use tokens; everything else must.
  const rules = stylesCss.replace(/\/\*[\s\S]*?\*\//g, "").replace(/@media[^{]*\{/g, "");

  it("use no colours of their own", () => {
    expect(rules).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i);
  });

  it("use no sizes of their own", () => {
    expect(rules).not.toMatch(/\d(px|rem|em|vw|vh)\b/);
  });

  it("use only tokens that exist", () => {
    const known = new Set<string>([...THEME_VARIABLES, ...SHARED_VARIABLES]);
    const used = new Set([...stylesCss.matchAll(/var\((--hd-[\w-]+)\)/g)].map((m) => m[1] as string));
    for (const name of used) expect(known.has(name), name).toBe(true);
  });
});
