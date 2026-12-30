// How the front page moves with the scroll position. Only numbers and strings in
// and out, so the tests can use it.

/** Screens of scrolling for one page: first its ring turns, then the next page is torn over it. */
export const PAGE_SCREENS = 1.5;
/** The part of that for the ring. */
export const RING_PART = 0.7;
/** After the last page's ring there is a little left, so it comes to rest. */
const REST_SCREENS = 1.1;

/** How high the page has to be, in screens. */
export function trackScreens(pages: number): number {
  return (pages - 1) * PAGE_SCREENS + PAGE_SCREENS * RING_PART + REST_SCREENS;
}

const clamp = (value: number) => Math.min(1, Math.max(0, value));
/** Slow at both ends. */
const smooth = (value: number) => {
  const t = clamp(value);
  return t * t * (3 - 2 * t);
};

export interface PageMotion {
  /** Whether any of the page is on screen. */
  seen: boolean;
  /** 0: still below the screen, 1: it covers all of it. */
  torn: number;
  /** The screen in front of the ring. In between: a fraction. Below 0 while the page comes in. */
  turn: number;
}

/** `at`: how many pages were scrolled past, with a fraction. */
export function pageMotion(at: number, page: number, screens: number): PageMotion {
  const mine = at - page;
  const torn = page === 0 ? 1 : smooth((mine + 1 - RING_PART) / (1 - RING_PART));
  const seen = torn > 0 && mine < 1;
  if (mine < 0) return { seen, torn, turn: -0.9 * (1 - torn) };
  // Every screen rests in front for a moment.
  const raw = clamp(mine / RING_PART) * (screens - 1);
  const from = Math.min(screens - 1, Math.floor(raw));
  return { seen, torn, turn: from + smooth((raw - from - 0.25) / 0.6) };
}

/** The page whose colours lead: the next one takes over once it covers half the screen. */
export function leadingPage(at: number, pages: number): number {
  return Math.min(pages - 1, Math.max(0, Math.floor(at + (1 - RING_PART) / 2)));
}

/** Uneven like torn paper, and the same every time. */
const roughness = Array.from(
  { length: 260 },
  (_, i) => Math.sin(i * 1.7) * 2.6 + Math.sin(i * 0.53 + 1) * 5 + Math.sin(i * 4.1) * 1.8 + (((i * 7919) % 13) - 6) * 0.45,
);
const STEP = 14;

/** The part of a page below a torn edge, for clip-path. `torn` as in PageMotion; `lift` moves the edge up. */
export function tornEdge(torn: number, width: number, height: number, seed: number, lift = 0): string {
  if (torn >= 1) return "none";
  const y = (1 - torn) * (height + 40) - 34 - lift;
  const points = [];
  for (let x = 0, i = seed; x <= width + STEP; x += STEP, i++) {
    points.push(`${x}px ${(y + roughness[i % roughness.length]! + Math.sin(x / 210 + seed) * 7).toFixed(1)}px`);
  }
  return `polygon(${points.join(",")},${width + 2 * STEP}px ${height}px,0px ${height}px)`;
}

/** The radius of a ring of flat cards that stand side by side with some room. */
export function ringRadius(cards: number, cardWidth: number): number {
  return (cardWidth * 1.16) / (2 * Math.tan(Math.PI / cards));
}
