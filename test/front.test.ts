import { describe, expect, it } from "vitest";
import { leadingPage, pageMotion, PAGE_SCREENS, RING_PART, ringRadius, tornEdge, trackScreens } from "../src/client/front/motion";
import { FRONT_PAGES, FRONT_THEMES } from "../src/client/front/pages";
import { en } from "../src/client/i18n/en";
import { KITCHEN_THEMES, THEMES } from "../src/shared/rules";

describe("the pages of the front page", () => {
  it("show every party theme once, starting with the standard look", () => {
    expect([...FRONT_THEMES].sort()).toEqual([...THEMES].sort());
    expect(FRONT_THEMES[0]).toBe("everyday");
  });

  it("end with every look of the kitchen", () => {
    const names = FRONT_PAGES.at(-1)!.screens.map(({ name }) => name);
    expect(names).toEqual(KITCHEN_THEMES.slice(1).map((look) => `theme.${look}`));
  });

  it("have a picture in both sizes for every screen, each one once", () => {
    const pictures = FRONT_PAGES.flatMap(({ screens }) => screens.flatMap(({ src, large }) => [src, large]));
    expect(pictures.every((src) => src.endsWith(".webp"))).toBe(true);
    expect(new Set(pictures).size).toBe(pictures.length);
  });

  it("name nobody", () => {
    const words = Object.entries(en).flatMap(([key, text]) => (key.startsWith("front.") ? [text] : []));
    expect(words.join(" ")).not.toMatch(/Anna|Marco|Rosa|Mia|Noah/);
  });
});

describe("scrolling the front page", () => {
  it("rests on every screen of a ring before the next page comes", () => {
    const fronts = [0, 1 / 3, 2 / 3, 1].map((part) => pageMotion(part * RING_PART, 0, 4));
    expect(fronts.map(({ turn }) => Math.round(turn))).toEqual([0, 1, 2, 3]);
    expect(pageMotion(RING_PART, 1, 4)).toMatchObject({ torn: 0, seen: false });
  });

  it("tears the next page in from below, and then stops drawing the one before it", () => {
    const during = 1 - (1 - RING_PART) / 2;
    expect(pageMotion(during, 0, 4).seen).toBe(true);
    const next = pageMotion(during, 1, 4);
    expect(next.seen).toBe(true);
    expect(next.torn).toBeCloseTo(0.5);
    expect(next.turn).toBeLessThan(0);
    expect(pageMotion(1, 0, 4).seen).toBe(false);
    expect(pageMotion(1, 1, 4)).toEqual({ seen: true, torn: 1, turn: 0 });
  });

  it("shows at most two pages at once, and always at least one", () => {
    const pages = FRONT_PAGES.length;
    const end = trackScreens(pages) - 1;
    for (let scrolled = 0; scrolled <= end; scrolled += 0.05) {
      const seen = FRONT_PAGES.filter((page, index) => pageMotion(scrolled / PAGE_SCREENS, index, page.screens.length).seen);
      expect(seen.length, String(scrolled)).toBeGreaterThanOrEqual(1);
      expect(seen.length, String(scrolled)).toBeLessThanOrEqual(2);
    }
  });

  it("ends on the last screen of the last page", () => {
    const at = (trackScreens(FRONT_PAGES.length) - 1) / PAGE_SCREENS;
    const last = FRONT_PAGES.length - 1;
    const { torn, turn } = pageMotion(at, last, FRONT_PAGES[last]!.screens.length);
    expect(torn).toBe(1);
    expect(Math.round(turn)).toBe(FRONT_PAGES[last]!.screens.length - 1);
    expect(leadingPage(at, FRONT_PAGES.length)).toBe(last);
  });

  it("starts at the first page, also when a browser pulls past the top", () => {
    expect(pageMotion(0, 0, 4)).toEqual({ seen: true, torn: 1, turn: 0 });
    expect(leadingPage(-0.5, 11)).toBe(0);
  });
});

describe("the torn edge", () => {
  it("is not there on a page that covers the screen", () => {
    expect(tornEdge(1, 390, 844, 17)).toBe("none");
  });

  it("goes over the whole width and is the same every time", () => {
    const edge = tornEdge(0.5, 390, 844, 17);
    expect(edge).toBe(tornEdge(0.5, 390, 844, 17));
    const xs = [...edge.matchAll(/(-?[\d.]+)px -?[\d.]+px/g)].map((match) => Number(match[1]));
    expect(Math.min(...xs)).toBe(0);
    expect(Math.max(...xs)).toBeGreaterThan(390);
  });

  it("starts below the screen and moves up", () => {
    const height = (torn: number) => Number(/polygon\(0px (-?[\d.]+)px/.exec(tornEdge(torn, 390, 844, 17))![1]);
    expect(height(0)).toBeGreaterThan(820);
    expect(height(0.5)).toBeLessThan(height(0.1));
    expect(height(0.99)).toBeLessThan(0);
  });
});

it("leaves room between the cards of a ring", () => {
  // Two neighbours touch when the radius is exactly this.
  const touching = 200 / (2 * Math.tan(Math.PI / 8));
  expect(ringRadius(8, 200)).toBeGreaterThan(touching);
});
