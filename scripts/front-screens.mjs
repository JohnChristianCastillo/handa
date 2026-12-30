// The screens in the rings of the front page, one set per theme:
//
//   npm run front-screens
//
// Run it again after a theme or one of these pages changed. Needs a running dev
// server (`npm run dev`). Uses the made-up data of shots.mjs with other names, so
// nobody's real party is ever shown. Writes to src/client/front/screens/.
/* global document, Image, scrollTo, scrollY -- used inside callbacks that run in the page */
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";
import { answer, guests, parties } from "./shots.mjs";

const base = new URL(process.env.SHOTS_URL ?? "http://localhost:5174");
const outDir = path.resolve("src/client/front/screens");
const foodDir = path.resolve("scripts/front-food");

const DAY = 24 * 60 * 60 * 1000;
/** Two sizes: for phones and laptops, and (in large/) for large and sharp screens. */
const SIZES = [
  { dir: outDir, width: 440, height: 880, quality: 0.74 },
  { dir: path.join(outDir, "large"), width: 880, height: 1760, quality: 0.7 },
];

// Family names that could be anybody's. The first one is the person who looks.
["Ate", "Tita", "Kuya", "Lola"].forEach((name, index) => (guests[index].name = name));

const PARTIES = {
  everyday: ["Sunday lunch", "2027-03-14T12:30:00+01:00"],
  newyear: ["New Year’s Eve", "2027-12-31T19:00:00+01:00"],
  balloons: ["Bunso turns six", "2027-05-08T15:00:00+02:00"],
  cake: ["Kuya turns sixteen", "2027-06-19T18:00:00+02:00"],
  flowers: ["Lola turns eighty", "2027-09-12T12:00:00+02:00"],
  fiesta: ["Fiesta at Tita’s", "2027-05-15T17:00:00+02:00"],
  traditional: ["Family reunion", "2027-08-21T12:30:00+02:00"],
  laidtable: ["Dinner with friends", "2027-10-08T19:30:00+02:00"],
  stilllife: ["A long evening", "2027-11-13T20:00:00+01:00"],
  christmas: ["Christmas dinner", "2027-12-25T18:00:00+01:00"],
};

/** `click`: a button to press first. `card`: scrolls the card around this heading to the top. */
const SCREENS = [
  { name: "party", path: "" },
  { name: "dishes", path: "", card: "#course-main" },
  { name: "dish", path: "", click: "More for Chicken adobo" },
  { name: "shopping", path: "/shopping", card: "#shopping-to-buy" },
];
const KITCHEN = [
  ["classic", "/shopping"],
  ["rustic", "/calendar"],
  ["lola", "/shopping"],
  ["bistro", "/calendar"],
  ["recipebox", "/shopping"],
];

const shots = [
  ...Object.entries(PARTIES).flatMap(([theme, [name, start]]) => {
    const startsAt = Date.parse(start);
    const view = parties[`theme-${theme}`];
    view.party = { ...view.party, name, startsAt, lockAt: startsAt - 1.5 * DAY };
    return SCREENS.map((screen) => ({ ...screen, name: `${theme}-${screen.name}`, path: `/p/theme-${theme}${screen.path}`, now: startsAt - 6 * DAY }));
  }),
  ...KITCHEN.map(([look, page]) => ({ name: `kitchen-${look}`, path: page, kitchen: "list", look })),
];

for (const { dir } of SIZES) await mkdir(dir, { recursive: true });
const browser = await chromium.launch({ channel: "msedge" });
const converter = await browser.newPage();
try {
  for (const shot of shots) {
    const context = await browser.newContext({ viewport: { width: 390, height: 780 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
    const page = await context.newPage();
    await page.route(new URL("/api/**", base).href, async (route) => {
      const url = new URL(route.request().url());
      const food = path.join(foodDir, `${/\/photos\/([\w-]+)/.exec(url.pathname)?.[1]}.webp`);
      if (existsSync(food)) return route.fulfill({ path: food, contentType: "image/webp" });
      const [status, body] = answer(url, { kitchen: true, ...shot });
      if (typeof body === "string") return route.fulfill({ status, body, contentType: "image/svg+xml" });
      return route.fulfill({ status, json: shot.now && "now" in body ? { ...body, now: shot.now } : body });
    });
    await page.goto(new URL(shot.path, base).href, { waitUntil: "networkidle" });
    await page.evaluate(() => document.fonts.ready);
    if (shot.click) await page.getByRole("button", { name: shot.click }).first().click();
    if (shot.card) {
      await page.locator(shot.card).evaluate((heading) => scrollTo(0, heading.closest(".hd-course").getBoundingClientRect().top + scrollY - 26));
    }
    await page.waitForTimeout(400);
    const png = (await page.screenshot({ animations: "disabled" })).toString("base64");
    await context.close();
    for (const size of SIZES) {
      const webp = await converter.evaluate(async ([data, { width, height, quality }]) => {
        const image = new Image();
        image.src = `data:image/png;base64,${data}`;
        await image.decode();
        const canvas = Object.assign(document.createElement("canvas"), { width, height });
        const pen = canvas.getContext("2d");
        pen.imageSmoothingQuality = "high";
        pen.drawImage(image, 0, 0, width, height);
        return canvas.toDataURL("image/webp", quality).split(",")[1];
      }, [png, size]);
      await writeFile(path.join(size.dir, `${shot.name}.webp`), Buffer.from(webp, "base64"));
    }
  }
} finally {
  await browser.close();
}
console.log(`${shots.length} screens in ${outDir}`);
