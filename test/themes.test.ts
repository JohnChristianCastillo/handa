import { describe, expect, it } from "vitest";
import { SHARED_VARIABLES, THEME_VARIABLES } from "../src/client/themes/contract";
import christmasCss from "../src/client/themes/christmas/theme.css?raw";
import everydayCss from "../src/client/themes/everyday/theme.css?raw";
import newyearCss from "../src/client/themes/newyear/theme.css?raw";
import sharedCss from "../src/client/themes/shared.css?raw";
import stylesCss from "../src/client/styles.css?raw";
import { THEMES } from "../src/shared/rules";

/** Themes with their own CSS. A theme the API accepts without CSS yet shows in Everyday. */
const THEME_CSS: Record<string, string> = {
  everyday: everydayCss,
  christmas: christmasCss,
  newyear: newyearCss,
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
  it("only has CSS for themes the API accepts", () => {
    for (const id of Object.keys(THEME_CSS)) expect(THEMES).toContain(id);
  });
});

describe.each(Object.entries(THEME_CSS))("theme %s", (id, css) => {
  const vars = themeVariables(id, css);
  const ground = parseColor(vars["--hd-ground-color"] ?? "");
  const color = (name: string) => over(parseColor(vars[name] ?? ""), ground);

  it("defines every contract variable", () => {
    expect(Object.keys(vars).sort()).toEqual([...THEME_VARIABLES].sort());
  });

  it.each([
    ["--hd-ink", "--hd-surface"],
    ["--hd-ink-muted", "--hd-surface"],
    ["--hd-on-ground", "--hd-ground-color"],
    ["--hd-on-ground-muted", "--hd-ground-color"],
    ["--hd-link-on-ground", "--hd-ground-color"],
    ["--hd-primary", "--hd-surface"],
    ["--hd-primary-ink", "--hd-primary"],
    ["--hd-primary-ink", "--hd-primary-hover"],
    ["--hd-primary-ink", "--hd-danger"],
    ["--hd-danger", "--hd-surface"],
    ["--hd-card-ink", "--hd-card"],
    ["--hd-mine-ink", "--hd-mine"],
    ["--hd-surface", "--hd-ink"],
    // Your own dish row: its text and the other cooks' names on the green band.
    ["--hd-ink", "--hd-mine-row"],
    ["--hd-ink-muted", "--hd-mine-row"],
    ["--hd-card-ink", "--hd-mine-row"],
  ])("has readable text: %s on %s", (fg, bg) => {
    expect(contrast(color(fg), color(bg))).toBeGreaterThanOrEqual(4.5);
  });

  // The tray's edge shows through its rim or, on a dark ground, its white fill.
  it("has a visible tray edge on the ground", () => {
    const best = Math.max(contrast(color("--hd-rim"), ground), contrast(color("--hd-surface"), ground));
    expect(best).toBeGreaterThanOrEqual(3);
  });

  it.each([
    ["--hd-input-line", "--hd-surface"],
    ["--hd-open-line", "--hd-surface"],
    ["--hd-mine", "--hd-mine-row"],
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

describe("christmas decoration", () => {
  const reduced = /@media \(prefers-reduced-motion: reduce\)\s*\{([\s\S]*)\}\s*$/.exec(christmasCss)?.[1] ?? "";

  it("stops every animation under reduced motion", () => {
    expect(reduced).toMatch(/\.theme-decor \*,[\s\S]*::before,[\s\S]*::after\s*\{\s*animation: none !important;/);
  });

  it("hides the snow and rests Santa under reduced motion", () => {
    expect(reduced).toMatch(/\.xmas-snow\s*\{\s*display: none;/);
    expect(reduced).toMatch(/\.xmas-santa\s*\{[^}]*transform: none;/);
  });

  it("animates only inside the decoration", () => {
    const animated = [...christmasCss.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{[^}]*\banimation:\s*xmas-/g)].map((m) => (m[1] as string).trim());
    expect(animated.length).toBeGreaterThan(0);
    for (const selector of animated) expect(selector).toMatch(/^\.xmas-/);
  });
});

describe("new year decoration", () => {
  const css = newyearCss.replace(/\/\*[\s\S]*?\*\//g, "");
  const reduced = /@media \(prefers-reduced-motion: reduce\)\s*\{([\s\S]*)\}\s*$/.exec(css)?.[1] ?? "";

  it("stops every animation under reduced motion", () => {
    expect(reduced).toMatch(/\.theme-decor \*,[\s\S]*::before,[\s\S]*::after\s*\{\s*animation: none !important;/);
  });

  it("animates only inside the decoration", () => {
    const animated = [...css.matchAll(/([^{}]+)\{[^}]*\banimation(?:-name)?:(?!\s*none)/g)].map((m) => (m[1] as string).trim());
    expect(animated.length).toBeGreaterThan(0);
    for (const selector of animated) expect(selector).toMatch(/^\.ny-/);
  });

  it("animates only transform and opacity", () => {
    const keyframes = [...css.matchAll(/@keyframes [\w-]+\s*\{((?:[^{}]*\{[^{}]*\})*)\s*\}/g)].map((m) => m[1] as string);
    expect(keyframes.length).toBeGreaterThan(0);
    for (const frames of keyframes) {
      const properties = [...frames.matchAll(/([\w-]+)\s*:/g)].map((m) => m[1] as string);
      expect(properties.length).toBeGreaterThan(0);
      for (const property of properties) expect(["transform", "opacity"]).toContain(property);
    }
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
