// Full-page screenshots of the main pages, for design review.
//
//   npm run shots -- [output folder]
//
// Needs a running dev server (`npm run dev`). The API is answered with the made-up
// data below, so no local database rows are needed. SHOTS_URL points it elsewhere,
// SHOTS_DIR sets the folder when no argument is given (default: screenshots/).
// Uses the installed Microsoft Edge, so no browser download is needed. Any request
// to another host is reported as an error.
/* global document -- used inside callbacks that run in the page */
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const base = new URL(process.env.SHOTS_URL ?? "http://localhost:5174");
const outDir = path.resolve(process.argv[2] ?? process.env.SHOTS_DIR ?? "screenshots");

const VIEWPORTS = [
  { name: "desktop", width: 1440, height: 900, deviceScaleFactor: 1, isMobile: false },
  { name: "phone", width: 390, height: 844, deviceScaleFactor: 2, isMobile: true },
];
/** Extra widths for shots with `narrow: true`. */
const NARROW_VIEWPORTS = [
  { name: "360", width: 360, height: 740, deviceScaleFactor: 2, isMobile: true },
  { name: "320", width: 320, height: 640, deviceScaleFactor: 2, isMobile: true },
];

// ---------- made-up data ----------

const HOUR = 60 * 60 * 1000;
const now = Date.now();
const anna = { id: "anna", name: "Anna" };
const marco = { id: "marco", name: "Marco" };
const rosa = { id: "rosa", name: "Rosa" };
const lola = { id: "lola", name: "Lola Maria Concepcion" };
export const guests = [anna, marco, rosa, lola];

function party(id, name, startsIn, theme = "everyday") {
  const startsAt = now + startsIn;
  return { id, name, startsAt, lockAt: startsAt - 36 * HOUR, theme };
}

let ideaSeq = 0;
function idea(name, course, suggestedBy, cooks, note = null) {
  ideaSeq++;
  return { id: `idea-${ideaSeq}`, name, course, note, suggestedBy, cooks, photoId: null, hasRecipe: false, createdAt: now - (100 - ideaSeq) * HOUR };
}

const mixedIdeas = [
  idea("Chicken adobo", "main", anna, [marco, anna]),
  idea("Stuffed turkey", "main", marco, [], "Needs a big oven dish."),
  idea("Garlic rice", "side", lola, [lola]),
  idea("Pancit canton", "side", rosa, [anna]),
  idea("Leche flan", "dessert", rosa, [rosa]),
  idea("Bibingka", "dessert", marco, [anna]),
  idea("Chocolate mousse", "dessert", anna, []),
  idea("Calamansi juice", "drinks", marco, [anna]),
];

// Demo photos are drawn shapes (SVG), not pictures: a landscape, a portrait and a square one.
mixedIdeas[0].photoId = "photo-adobo";
mixedIdeas[2].photoId = "photo-rice";
mixedIdeas[4].photoId = "photo-flan";
// Recipes: link and text (adobo), only a link (garlic rice), only text (leche flan).
const RECIPES = {
  [mixedIdeas[0].id]: {
    url: "https://www.example.com/recipes/chicken-adobo",
    body: "1 kg chicken thighs\n1/2 cup soy sauce\n1/3 cup cane vinegar\n1 head garlic, crushed\n3 bay leaves\n\nMarinate the chicken in soy sauce and garlic for an hour. Simmer everything with the vinegar, uncovered, for 30 minutes, then let the sauce reduce until glossy.",
    updatedAt: now,
  },
  [mixedIdeas[2].id]: { url: "https://panlasangpinoy.example.org/garlic-fried-rice/", body: null, updatedAt: now },
  [mixedIdeas[4].id]: {
    url: null,
    body: "Lola's way, for one llanera:\n\n10 egg yolks\n1 can condensed milk\n1 can evaporated milk\n1 tsp calamansi zest\n\nCaramel first: melt 1/2 cup sugar in the llanera until amber. Mix the rest gently, without foam, strain it twice and pour it over the caramel. Steam on low heat for 40 minutes with a cloth under the lid. Cool, then chill overnight before turning it out.",
    updatedAt: now,
  },
};
for (const id of Object.keys(RECIPES)) mixedIdeas.find((one) => one.id === id).hasRecipe = true;

const PHOTOS = {
  "photo-adobo": { width: 1600, height: 1200, ground: "#7a4a2a", shapes: ['<ellipse cx="50%" cy="55%" rx="38%" ry="34%" fill="#f4efe4"/>', '<circle cx="42%" cy="50%" r="11%" fill="#5b3418"/>', '<circle cx="58%" cy="60%" r="10%" fill="#6e4021"/>', '<circle cx="55%" cy="42%" r="7%" fill="#4a2a12"/>'] },
  "photo-rice": { width: 1200, height: 1200, ground: "#3f6e8c", shapes: ['<circle cx="50%" cy="50%" r="40%" fill="#ffffff"/>', '<circle cx="50%" cy="50%" r="30%" fill="#f3ead2"/>', '<circle cx="44%" cy="46%" r="3%" fill="#c99a3b"/>', '<circle cx="57%" cy="55%" r="3%" fill="#c99a3b"/>'] },
  "photo-flan": { width: 1200, height: 1600, ground: "#e9dccb", shapes: ['<ellipse cx="50%" cy="60%" rx="42%" ry="18%" fill="#ffffff"/>', '<ellipse cx="50%" cy="52%" rx="30%" ry="14%" fill="#e2a33c"/>', '<ellipse cx="50%" cy="46%" rx="26%" ry="9%" fill="#8a4b12"/>'] },
};

/** A drawn demo photo as SVG; the thumbnail is the square centre of it, like the app makes it. */
function photoSvg(photoId, thumb) {
  const photo = PHOTOS[photoId];
  if (!photo) return null;
  const side = Math.min(photo.width, photo.height);
  const viewBox = thumb ? `${(photo.width - side) / 2} ${(photo.height - side) / 2} ${side} ${side}` : `0 0 ${photo.width} ${photo.height}`;
  const size = thumb ? 'width="224" height="224"' : `width="${photo.width}" height="${photo.height}"`;
  return `<svg xmlns="http://www.w3.org/2000/svg" ${size} viewBox="${viewBox}"><svg width="${photo.width}" height="${photo.height}"><rect width="100%" height="100%" fill="${photo.ground}"/>${photo.shapes.join("")}</svg></svg>`;
}

// ---------- recipes of people with Kitchen ----------

function ownRecipe(id, name, course, owner, ingredients, more = {}) {
  const rows = ingredients.map(([amount, ingredient], index) => ({ id: `${id}-${index}`, name: ingredient, amount }));
  return { id, name, course, owner, sharedWith: owner === anna ? "me" : "everyone", url: null, body: null, serves: null, ingredients: rows, photoId: null, createdAt: now, updatedAt: now, ...more };
}

const ownRecipes = [
  ownRecipe("adobo", "Chicken adobo", "main", anna, [["1.5 kg", "Chicken thighs"], ["1/2 cup", "Soy sauce"], ["1/3 cup", "Cane vinegar"], ["2-3 cloves", "Garlic"], ["1 cup + 2 tbsp", "Water"], ["a pinch", "Black pepper"], [null, "Bay leaves"]], {
    serves: "4",
    sharedWith: "everyone",
    photoId: "photo-adobo",
    url: "https://www.example.com/recipes/chicken-adobo",
    body: "Marinate the chicken in soy sauce and garlic for an hour.\n\nSimmer everything with the vinegar, uncovered, for 30 minutes, then let the sauce reduce until glossy.",
  }),
  ownRecipe("flan", "Leche flan", "dessert", anna, [["10", "Egg yolks"], ["1 can", "Condensed milk"]], { sharedWith: "kitchen", photoId: "photo-flan", serves: "8 to 10 people" }),
  ownRecipe("sinigang", "Sinigang na baboy sa sampalok with extra vegetables", "main", anna, [["1 kg", "Pork ribs"], ["40 g", "Tamarind"]]),
  ownRecipe("rice", "Garlic rice", "side", rosa, [["3 cups", "Cooked rice"], ["6 cloves", "Garlic"]], { photoId: "photo-rice", serves: "4", body: "Fry the garlic slowly until golden. Add the rice and salt." }),
  ownRecipe("tea", "Ginger tea", "drinks", rosa, [[null, "Ginger"], [null, "Honey"]]),
  // Readable because Rosa uses the same kitchen.
  ownRecipe("karekare", "Kare-kare", "main", rosa, [["1 kg", "Oxtail"], ["200 g", "Peanut butter"]], { sharedWith: "kitchen" }),
];

/** The recipe answers; `kitchen` is "empty", "full" or true. */
function kitchenAnswer(pathname, kitchen) {
  const recipes = kitchen === "empty" ? [] : kitchen === "shared" ? ownRecipes.filter((one) => one.owner !== anna) : ownRecipes;
  const room = { me: anna, count: kitchen === "full" ? 60 : recipes.filter((one) => one.owner === anna).length, limit: 60 };
  if (pathname === "/api/recipes") {
    const list = recipes.map(({ ingredients, ...one }) => ({ ...one, hasPhoto: one.photoId !== null, ingredientNames: ingredients.map((row) => row.name) }));
    return [200, { ...room, recipes: list.sort((a, b) => a.name.localeCompare(b.name)) }];
  }
  const found = recipes.find((one) => pathname === `/api/recipes/${one.id}`);
  return found ? [200, { ...room, recipe: found }] : [404, { error: "not_found" }];
}

const kitchenPart = (id, name, amount, addedBy, gotBy = null) => ({ id, name, amount, addedBy, gotBy, gotAt: gotBy ? now : null, createdAt: now });

/** GET /api/kitchen: two ticked recipes, items added by hand, and salt and soy sauce usually at home. */
function shoppingAnswer(kitchen) {
  const alone = kitchen === "sharing-none" || kitchen === "invited" || kitchen === "empty";
  const base = {
    me: anna,
    today: "2026-12-28",
    ownerId: kitchen === "member" ? "rosa" : "anna",
    people: alone ? [anna] : kitchen === "member" ? [rosa, anna] : [anna, rosa],
    invitedBy: kitchen === "invited" ? [rosa] : [],
  };
  if (kitchen !== "list" && kitchen !== "hidden") return { ...base, meals: [], items: [], pantry: [] };
  const meal = (recipe, scale, extra, got = []) => ({
    id: `meal-${recipe.id}`, name: recipe.name, recipeId: recipe.id, scale, day: null, title: null, addedBy: anna, createdAt: now, updatedAt: now,
    ingredients: [...recipe.ingredients, ...extra].map((row) => ({ ...row, gotBy: got.includes(row.name) ? rosa : null, gotAt: got.includes(row.name) ? now : null })),
  });
  const [adobo, , sinigang, rice, , karekare] = ownRecipes;
  const extra = (id, amount, name) => ({ id, name, amount });
  return {
    ...base,
    meals: [
      meal(adobo, "2", [extra("a1", "2", "Onions"), extra("a2", null, "Salt")], ["Bay leaves"]),
      meal(sinigang, "1", [extra("s1", "1", "onions"), extra("s2", "a pinch", "salt")]),
      meal(rice, "0.5", []),
      // Only for Rosa: the others get its name and ingredients, not its id.
      ...(kitchen === "hidden" ? [{ ...meal(karekare, "1", []), recipeId: null }] : []),
    ],
    items: [kitchenPart("i1", "Kitchen paper", "2 rolls", rosa), kitchenPart("i2", "Coffee", null, anna), kitchenPart("i3", "Oat milk", "1 l", anna, anna)],
    pantry: ["salt", "soy sauce", "black pepper"],
  };
}

/** GET /api/kitchen/calendar: the week or month of 28 December, with everything it can hold. "empty" is an empty one. */
function calendarAnswer(kitchen, from) {
  if (kitchen === "empty" || !["2026-12-28", "2026-11-30"].includes(from)) return { meals: [], parties: [], titles: [] };
  const meal = (id, day, name, title = null, done = false) => ({ id, name, day, title, done });
  return {
    meals: [
      meal("c1", "2026-12-28", "Pancit canton", null, true),
      meal("c2", "2026-12-28", "Leche flan", "Dessert"),
      meal("c3", "2026-12-28", "Chicken adobo"),
      meal("c4", "2026-12-29", "Sinigang na baboy sa sampalok with extra vegetables", "Dinner"),
      meal("c5", "2026-12-29", "Toast", "Breakfast"),
      meal("c6", "2026-12-29", "Fruit salad", "After football"),
      meal("c7", "2027-01-01", "Leftovers"),
      ...(from === "2026-11-30" ? [meal("c8", "2026-12-04", "Garlic rice", null, true), meal("c9", "2026-12-12", "Eating out", null, true), meal("c10", "2026-12-24", "Lumpia"), meal("c11", "2026-12-24", "Pancit canton")] : []),
    ],
    parties: [
      { id: "mixed-newyear", name: "New Year’s Eve", theme: "newyear", day: "2026-12-31", startsAt: Date.parse("2026-12-31T18:00:00Z") },
      { id: "mixed", name: "Second Christmas with everyone", theme: "christmas", day: "2027-01-02", startsAt: Date.parse("2027-01-02T11:30:00Z") },
    ],
    titles: ["After football", "Birthday", "Brunch", "Dessert", "Dinner", "For the freezer", "Lunch at work", "Merienda", "Potluck"],
  };
}

/** GET /api/kitchen/days/:day */
function dayAnswer(day) {
  const { meals, parties } = calendarAnswer(true, "2026-12-28");
  const recipes = { "Chicken adobo": ownRecipes[0], "Leche flan": ownRecipes[1] };
  return {
    meals: meals.filter((meal) => meal.day === day).map((meal) => {
      const recipe = recipes[meal.name];
      if (!recipe) return { ...meal, scale: "1", ingredients: [], recipe: null };
      const { id, url, body, photoId } = recipe;
      return { ...meal, scale: meal.title ? "1" : "2", ingredients: recipe.ingredients, recipe: { id, url, body, photoId } };
    }),
    parties: parties.filter((party) => party.day === day),
  };
}

let itemSeq = 0;
function item(name, amount, addedBy, { dish = null, gettingBy = null, boughtBy = null } = {}) {
  itemSeq++;
  const createdAt = now - (50 - itemSeq) * HOUR;
  return { id: `item-${itemSeq}`, name, amount, dish, addedBy, gettingBy, boughtBy, boughtAt: boughtBy ? createdAt + HOUR : null, createdAt };
}

const adobo = { id: mixedIdeas[0].id, name: "Chicken adobo" };
const flan = { id: mixedIdeas[4].id, name: "Leche flan" };
const turkey = { id: mixedIdeas[1].id, name: "Stuffed turkey" };
const mousse = { id: mixedIdeas[6].id, name: "Chocolate mousse" };
const pancit = { id: mixedIdeas[3].id, name: "Pancit canton" };
const bibingka = { id: mixedIdeas[5].id, name: "Bibingka" };
const mixedShopping = [
  item("Soy sauce", "1 cup", marco, { dish: adobo, gettingBy: anna }),
  item("Chicken thighs", "1.5 kg", anna, { dish: adobo }),
  item("Garlic", "1 head", anna, { dish: adobo }),
  item("Condensed milk", "2 cans", rosa, { dish: flan, gettingBy: rosa }),
  item("Ice", "3 bags", anna),
  item("Calamansi", "1 kg", marco, { gettingBy: lola }),
  item("Paper plates", null, lola),
  item("Whole turkey", "5 kg", marco, { dish: turkey }),
  item("Bread for the stuffing", "1 loaf", marco, { dish: turkey }),
  item("Dark chocolate", "200 g", anna, { dish: mousse }),
  item("Bay leaves", null, anna, { dish: adobo, boughtBy: marco }),
  item("Eggs", "12", rosa, { dish: flan, boughtBy: anna, gettingBy: anna }),
  item("soy sauce", "5 tsp", marco, { dish: pancit }),
  item("Garlic", "4 cloves", rosa, { dish: pancit, gettingBy: rosa }),
  item("eggs", "2", marco, { dish: bibingka, boughtBy: rosa }),
];
const allBought = [
  item("Rice noodles", "2 packs", rosa, { boughtBy: rosa }),
  item("Spring roll wrappers", "1 pack", lola, { boughtBy: anna }),
  item("Ube jam", "1 jar", anna, { boughtBy: marco }),
];

export const parties = {
  mixed: { party: party("mixed", "Christmas dinner", 5 * 24 * HOUR, "christmas"), guests, ideas: mixedIdeas, shopping: mixedShopping },
  empty: { party: party("empty", "New Year’s brunch", 12 * 24 * HOUR), guests, ideas: [], shopping: [] },
  locked: {
    party: party("locked", "Sunday lunch", 10 * HOUR),
    guests,
    ideas: [
      idea("Pancit", "main", rosa, [anna]),
      idea("Lumpia", "starter", marco, [anna]),
      idea("Shrimp crackers", "starter", rosa, [rosa]),
      idea("Fresh spring rolls", "starter", lola, [lola, anna]),
      idea("Ube cake", "dessert", anna, [rosa, marco]),
      idea("Halo-halo", "dessert", marco, [anna]),
      idea("Fruit salad", "dessert", anna, []),
    ],
    shopping: allBought,
  },
};
// The same lists in the other themes.
parties["mixed-everyday"] = { ...parties.mixed, party: { ...parties.mixed.party, id: "mixed-everyday", theme: "everyday" } };
parties["empty-christmas"] = { ...parties.empty, party: { ...parties.empty.party, id: "empty-christmas", theme: "christmas" } };
parties["locked-christmas"] = { ...parties.locked, party: { ...parties.locked.party, id: "locked-christmas", theme: "christmas" } };
parties["mixed-newyear"] = { ...parties.mixed, party: party("mixed-newyear", "New Year’s Eve", 6 * 24 * HOUR, "newyear") };

const me = {
  me: anna,
  google: { available: true, email: null },
  emails: { on: true },
  upcoming: [
    { ...parties.locked.party, myDishes: [{ id: "x", name: "Pancit", course: "main" }, { id: "w", name: "Halo-halo", course: "dessert" }] },
    { ...parties.mixed.party, myDishes: [{ id: "y", name: "Chicken adobo", course: "main" }, { id: "v", name: "Bibingka", course: "dessert" }, { id: "z", name: "Calamansi juice", course: "drinks" }] },
    { ...parties["mixed-newyear"].party, myDishes: [{ id: "n", name: "Pancit canton", course: "main" }] },
    { ...parties.empty.party, myDishes: [] },
  ],
  earlier: [{ ...party("old", "Easter picnic", -200 * 24 * HOUR), myDishes: [{ id: "o", name: "Potato salad", course: "side" }] }],
  now,
};

const adminPeople = {
  people: [
    { id: "anna", name: "Anna", isHost: true, hasLink: true, linkVersion: 1, googleEmail: null, emailsUnconfirmed: false, createdAt: now },
    { id: "marco", name: "Marco", isHost: false, hasLink: false, linkVersion: 2, googleEmail: "marco.castillo@example.com", emailsUnconfirmed: false, createdAt: now },
    { id: "rosa", name: "Rosa", isHost: false, hasLink: false, linkVersion: 0, googleEmail: null, emailsUnconfirmed: false, createdAt: now },
    { id: "lola", name: "Lola Maria Concepcion", isHost: false, hasLink: false, linkVersion: 0, googleEmail: null, emailsUnconfirmed: false, createdAt: now },
    { id: "ines", name: "Ines", isHost: false, hasLink: false, linkVersion: 2, googleEmail: "ines@example.com", createdAt: now },
    { id: "paolo", name: "Paolo", isHost: false, hasLink: false, linkVersion: 2, googleEmail: "paolo@example.com", createdAt: now },
    { id: "tess", name: "Tess", isHost: false, hasLink: false, linkVersion: 2, googleEmail: "tess@example.com", createdAt: now },
  ],
  checksEmails: true,
};
const adminEmailStatuses = {
  statuses: {
    marco: { status: "waiting", problem: null },
    ines: { status: "on", problem: null },
    paolo: { status: "off", problem: null },
    tess: { status: "waiting", problem: { reason: "limit", code: 2009 } },
  },
  emailCheck: "ok",
};
for (const person of adminPeople.people) Object.assign(person, { kitchen: person.id === "anna" || person.id === "rosa", recipeLimit: person.id === "rosa" ? 120 : null });

const adminParties = {
  parties: [parties.mixed, parties.empty, parties.locked].map((view) => ({ ...view.party, guestCount: view.guests.length, ideaCount: view.ideas.length })),
};

/** The invitation part of the admin party page: one to email, one skipped (not confirmed), one that may not have arrived, the rest not connected. */
function adminEmails(view) {
  const [first, second, third, ...rest] = view.guests;
  const list = (...people) => people.filter(Boolean);
  return {
    toInvite: list(first),
    invited: [],
    mayNotHaveArrived: list(third),
    notConfirmed: [],
    waiting: list(second),
    notConnected: rest,
    emailsOff: [],
    canInvite: view.party.startsAt > now,
  };
}

/** The API answer for a path, as [status, body]. */
export function answer({ pathname, searchParams }, { signedOut, host = false, admin = false, connected = false, kitchen = false, look = "everyday" }) {
  const photo = /^\/api\/(?:parties|recipes)\/[\w-]+\/photos\/([\w-]+)(\/thumb)?$/.exec(pathname);
  if (photo) {
    const svg = photoSvg(photo[1], Boolean(photo[2]));
    return svg ? [200, svg] : [404, { error: "not_found" }];
  }
  const recipe = /^\/api\/parties\/[\w-]+\/ideas\/([\w-]+)\/recipe$/.exec(pathname);
  if (recipe) return [200, { recipe: RECIPES[recipe[1]] ?? null }];
  if (kitchen && pathname.startsWith("/api/recipes")) {
    const [status, body] = kitchenAnswer(pathname, kitchen);
    return [status, { ...body, kitchen: true, kitchenTheme: look, isAdmin: admin }];
  }
  if (kitchen && pathname === "/api/kitchen/sharing") {
    const others = kitchen === "sharing-none" ? [] : [marco, { id: "long", name: "Maria Concepcion de los Santos-Villanueva" }];
    return [200, { waiting: kitchen === "sharing-none" ? [] : [{ id: "tita", name: "Tita Baby" }], others }];
  }
  if (kitchen && pathname === "/api/kitchen/calendar") return [200, calendarAnswer(kitchen, searchParams.get("from"))];
  if (kitchen && pathname.startsWith("/api/kitchen/days/")) return [200, dayAnswer(pathname.split("/").at(-1))];
  if (kitchen && pathname === "/api/kitchen") return [200, { ...shoppingAnswer(kitchen), kitchen: true, kitchenTheme: look, isAdmin: admin }];
  if (pathname === "/api/me") {
    if (signedOut) return [401, { error: "not_logged_in" }];
    return [200, { ...me, isAdmin: admin, kitchen: Boolean(kitchen), kitchenTheme: look, ...(connected ? { google: { available: true, email: "anna@example.com" } } : {}) }];
  }
  if (pathname === "/api/me/email-status") return [200, connected ? { status: "waiting", email: "anna@example.com" } : { status: null, email: null }];
  if (pathname === "/api/login-options") return [200, { google: true }];
  const participant = /^\/api\/parties\/([\w-]+)$/.exec(pathname);
  if (participant) {
    const view = parties[participant[1]];
    return view ? [200, { ...view, me: anna, meIsHost: host, isAdmin: admin, kitchen: Boolean(kitchen), kitchenTheme: look, now }] : [404, { error: "not_found" }];
  }
  if (pathname === "/api/admin/people") return [200, adminPeople];
  if (pathname === "/api/admin/people/emails") return [200, adminEmailStatuses];
  if (pathname === "/api/admin/parties") return [200, adminParties];
  const adminParty = /^\/api\/admin\/parties\/([\w-]+)$/.exec(pathname);
  if (adminParty && parties[adminParty[1]]) return [200, { ...parties[adminParty[1]], emails: adminEmails(parties[adminParty[1]]), now }];
  return [404, { error: "not_found" }];
}

// A recipe site's list as it is copied: bullets, checkboxes, a link, a heading and garlic twice.
const pastedList = [
  "For the noodles:",
  "* ▢1/2 lb [pork belly](https://example.com/pork-belly)",
  "* ▢6 cloves garlic minced",
  "* ▢1 medium onion sliced",
  "* ▢2 tablespoons soy sauce",
  "* ▢3 cloves garlic, crushed",
  "* ▢salt and pepper to taste",
].join("\n");

const THEMES = ["everyday", "stilllife", "laidtable", "traditional", "fiesta", "christmas", "newyear", "balloons", "cake", "flowers"];
for (const id of THEMES) {
  parties[`theme-${id}`] = { ...parties.mixed, party: party(`theme-${id}`, "Family dinner", 6 * 24 * HOUR, id) };
  parties[`long-${id}`] = { ...parties.mixed, party: party(`long-${id}`, "Tita Baby and Tito Boy’s silver wedding anniversary", 6 * 24 * HOUR, id) };
}

const KITCHEN_LOOKS = ["classic", "rustic", "lola", "bistro", "recipebox"];

const SHOTS = [
  // Every look of the kitchen: its three tabs, a recipe, and a window.
  ...KITCHEN_LOOKS.flatMap((look) => [
    { name: `look-${look}-shopping`, path: "/shopping", kitchen: "list", look, narrow: true },
    { name: `look-${look}-week`, path: "/calendar", kitchen: "list", look, narrow: true },
    { name: `look-${look}-month`, path: "/calendar", kitchen: "list", look, click: "Month" },
    { name: `look-${look}-day`, path: "/calendar/2026-12-28", kitchen: "list", look },
    { name: `look-${look}-recipes`, path: "/recipes", kitchen: true, look },
    { name: `look-${look}-recipe`, path: "/recipes/adobo", kitchen: true, look },
    { name: `look-${look}-sharing`, path: "/kitchen/sharing", kitchen: "list", look },
    { name: `look-${look}-invited`, path: "/shopping", kitchen: "invited", look },
    { name: `look-${look}-add`, path: "/calendar", kitchen: "list", look, click: "Add to Tuesday", fullPage: false },
    { name: `look-${look}-more`, path: "/shopping", kitchen: "list", look, click: "More for Garlic" },
  ]),
  // Every theme: both tabs, the dish window, and halfway down, where the ground stands still.
  ...THEMES.flatMap((id) => [
    { name: `theme-${id}`, path: `/p/theme-${id}` },
    { name: `theme-${id}-halfway`, path: `/p/theme-${id}`, scroll: "[aria-labelledby=course-dessert]", fullPage: false },
    { name: `theme-${id}-long-title`, path: `/p/long-${id}`, fullPage: false, narrow: true },
    { name: `theme-${id}-shopping`, path: `/p/theme-${id}/shopping` },
    { name: `theme-${id}-dish`, path: `/p/theme-${id}`, kitchen: true, click: "More for Chicken adobo", fullPage: false },
  ]),
  { name: "home", path: "/" },
  { name: "signed-out", path: "/", signedOut: true, fullPage: false, narrow: true },
  { name: "about", path: "/about", fullPage: false, narrow: true },
  { name: "about-signed-out", path: "/about", signedOut: true, fullPage: false },
  { name: "signed-out-calm", path: "/", signedOut: true, fullPage: false, reducedMotion: "reduce" },
  { name: "google-not-connected", path: "/not-connected" },
  { name: "google-welcome", path: "/welcome?next=/p/mixed" },
  { name: "google-connected", path: "/connected?next=/p/mixed", connected: true },
  { name: "google-link-replaced", path: "/link-replaced" },
  { name: "account", path: "/account" },
  { name: "account-connected", path: "/account", connected: true },
  { name: "home-connected", path: "/", connected: true },
  { name: "privacy", path: "/privacy", signedOut: true },
  { name: "stop-emails", path: "/stop-emails?t=demo", signedOut: true },
  { name: "google-problem-cancelled", path: "/google-problem?reason=cancelled&for=login" },
  { name: "google-problem-taken", path: "/google-problem?reason=taken&for=connect" },
  { name: "party-mixed", path: "/p/mixed" },
  { name: "party-mixed-everyday", path: "/p/mixed-everyday" },
  { name: "party-photo-christmas", path: "/p/mixed", click: "Show photo of Chicken adobo", fullPage: false },
  { name: "party-photo-everyday", path: "/p/mixed-everyday", click: "Show photo of Chicken adobo", fullPage: false },
  { name: "party-photo-portrait", path: "/p/mixed-everyday", click: "Show photo of Leche flan", fullPage: false },
  { name: "party-empty", path: "/p/empty" },
  { name: "party-locked", path: "/p/locked" },
  { name: "party-add-dialog", path: "/p/mixed", click: "Add an idea", fullPage: false },
  { name: "party-add-ingredients", path: "/p/mixed-everyday", click: ["Add an idea", "Ingredients (optional)", "Add another"], fullPage: false },
  { name: "party-ingredients-christmas", path: "/p/mixed", click: "Ingredients (", fullPage: false },
  { name: "party-ingredients-everyday", path: "/p/mixed-everyday", click: "Ingredients (", fullPage: false },
  { name: "paste-field-christmas", path: "/p/mixed", click: ["Ingredients (", "Paste a list"], fill: ["Ingredient list", pastedList], scroll: ".hd-paste", fullPage: false },
  { name: "paste-field-everyday", path: "/p/mixed-everyday", click: ["Ingredients (", "Paste a list"], fill: ["Ingredient list", pastedList], scroll: ".hd-paste", fullPage: false },
  { name: "paste-rows-christmas", path: "/p/mixed", click: ["Ingredients (", "Paste a list"], fill: ["Ingredient list", pastedList], submit: "Read the list", scroll: ".hd-read-rows", fullPage: false },
  { name: "paste-rows-everyday", path: "/p/mixed-everyday", click: ["Ingredients (", "Paste a list"], fill: ["Ingredient list", pastedList], submit: "Read the list", scroll: ".hd-read-rows", fullPage: false },
  { name: "paste-rows-end-christmas", path: "/p/mixed", click: ["Ingredients (", "Paste a list"], fill: ["Ingredient list", pastedList], submit: "Read the list", scroll: ".hd-read-summary", fullPage: false },
  { name: "paste-rows-end-everyday", path: "/p/mixed-everyday", click: ["Ingredients (", "Paste a list"], fill: ["Ingredient list", pastedList], submit: "Read the list", scroll: ".hd-read-summary", fullPage: false },
  { name: "paste-add-form", path: "/p/mixed-everyday", click: ["Add an idea", "Ingredients (optional)", "Paste a list"], fill: ["Ingredient list", pastedList], submit: "Read the list", scroll: ".hd-ingredient-rows", fullPage: false },
  { name: "recipe-both-christmas", path: "/p/mixed", dish: "Chicken adobo", click: "Recipe", fullPage: false },
  { name: "recipe-both-everyday", path: "/p/mixed-everyday", dish: "Chicken adobo", click: "Recipe", fullPage: false },
  { name: "recipe-link", path: "/p/mixed-everyday", dish: "Garlic rice", click: "Recipe", fullPage: false },
  { name: "recipe-text", path: "/p/mixed", dish: "Leche flan", click: "Recipe", fullPage: false },
  { name: "recipe-edit-christmas", path: "/p/mixed", click: ["More for Chicken adobo", "Edit photo and recipe"], fullPage: false },
  { name: "recipe-edit-everyday", path: "/p/mixed-everyday", click: ["More for Chicken adobo", "Edit photo and recipe"], fullPage: false },
  { name: "recipe-edit-bad-link", path: "/p/mixed-everyday", click: ["More for Chocolate mousse", "Add photo or recipe"], fill: ["Link to the recipe (optional)", "javascript:alert(1)"], submit: "Save", fullPage: false },
  { name: "recipe-edit-discard", path: "/p/mixed-everyday", click: ["More for Chocolate mousse", "Add photo or recipe"], fill: ["Recipe (optional)", "Mix, chill, serve."], press: "Escape", fullPage: false },
  { name: "order-christmas", path: "/p/mixed", host: true, section: "Desserts", click: "Change order" },
  { name: "order-everyday", path: "/p/mixed-everyday", host: true, section: "Desserts", click: "Change order" },
  { name: "order-mains-everyday", path: "/p/mixed-everyday", host: true, section: "Mains", click: "Change order", fullPage: false },
  { name: "order-drag-christmas", path: "/p/mixed", host: true, section: "Desserts", click: "Change order", drag: ["Chocolate mousse", -1.4] },
  { name: "order-drag-everyday", path: "/p/mixed-everyday", host: true, section: "Desserts", click: "Change order", drag: ["Leche flan", 1.6] },
  { name: "shopping-mixed-christmas", path: "/p/mixed/shopping" },
  { name: "shopping-mixed-everyday", path: "/p/mixed-everyday/shopping" },
  { name: "shopping-mixed-christmas-fold", path: "/p/mixed/shopping", fullPage: false },
  { name: "shopping-waiting-christmas", path: "/p/mixed/shopping", click: "Show (" },
  { name: "shopping-waiting-everyday", path: "/p/mixed-everyday/shopping", click: "Show (" },
  { name: "shopping-merged-christmas", path: "/p/mixed/shopping", check: "Merge the same ingredients" },
  { name: "shopping-merged-everyday", path: "/p/mixed-everyday/shopping", check: "Merge the same ingredients" },
  { name: "shopping-merged-open-christmas", path: "/p/mixed/shopping", check: "Merge the same ingredients", click: "Show 2 items" },
  { name: "shopping-merged-open-everyday", path: "/p/mixed-everyday/shopping", check: "Merge the same ingredients", click: "Show 2 items" },
  { name: "shopping-empty-everyday", path: "/p/empty/shopping" },
  { name: "shopping-empty-christmas", path: "/p/empty-christmas/shopping" },
  { name: "shopping-bought-everyday", path: "/p/locked/shopping" },
  { name: "shopping-bought-christmas", path: "/p/locked-christmas/shopping" },
  { name: "kitchen-recipes", path: "/recipes", kitchen: true },
  { name: "kitchen-recipes-all", path: "/recipes", kitchen: true, click: "All", fill: ["Search names and ingredients", "garlic"] },
  { name: "kitchen-recipes-no-match", path: "/recipes", kitchen: true, fill: ["Search names and ingredients", "ginger"], fullPage: false },
  { name: "kitchen-welcome", path: "/recipes", kitchen: "empty" },
  { name: "kitchen-welcome-shared", path: "/recipes", kitchen: "shared", narrow: true },
  { name: "kitchen-look-shared", path: "/recipes", kitchen: "shared", click: "Look at shared recipes" },
  { name: "kitchen-recipes-full", path: "/recipes", kitchen: "full" },
  { name: "kitchen-recipe", path: "/recipes/adobo", kitchen: true },
  { name: "kitchen-recipe-scaled", path: "/recipes/adobo", kitchen: true, click: "2x" },
  { name: "kitchen-recipe-portrait", path: "/recipes/flan", kitchen: true, fullPage: false },
  { name: "kitchen-recipe-other", path: "/recipes/rice", kitchen: true },
  { name: "kitchen-recipe-other-full", path: "/recipes/tea", kitchen: "full" },
  { name: "kitchen-recipe-gone", path: "/recipes/nope", kitchen: true },
  { name: "kitchen-recipe-delete", path: "/recipes/adobo", kitchen: true, click: "Delete recipe", fullPage: false },
  { name: "toparty-recipe", path: "/recipes/adobo", kitchen: true, click: "Add to a party", fullPage: false, narrow: true },
  { name: "toparty-recipe-scaled", path: "/recipes/adobo", kitchen: true, click: ["2x", "Add to a party"], fullPage: false },
  { name: "toparty-form", path: "/p/mixed", kitchen: true, section: "Mains", click: "Add an idea", fullPage: false },
  { name: "toparty-form-guest", path: "/p/mixed", section: "Mains", click: "Add an idea", fullPage: false },
  { name: "toparty-choose", path: "/p/mixed", kitchen: true, click: ["Add an idea", "Choose from my recipes"], fullPage: false, narrow: true },
  { name: "toparty-choose-all", path: "/p/mixed-everyday", kitchen: true, click: ["Add an idea", "Choose from my recipes", "All"], fullPage: false },
  { name: "toparty-choose-none", path: "/p/mixed-everyday", kitchen: "empty", click: ["Add an idea", "Choose from my recipes"], fullPage: false },
  { name: "toparty-step", path: "/p/mixed", kitchen: true, click: ["Add an idea", "Choose from my recipes", "Sinigang"], fullPage: false },
  { name: "toparty-mate", path: "/recipes/karekare", kitchen: true, fullPage: false },
  { name: "toparty-save-recipe", path: "/p/mixed-everyday", kitchen: true, dish: "Chicken adobo", click: "Recipe", fullPage: false, narrow: true },
  { name: "toparty-save-ingredients", path: "/p/mixed", kitchen: true, dish: "Stuffed turkey", click: "Ingredients (0 of 2)", fullPage: false },
  { name: "toparty-save-neither", path: "/p/mixed-everyday", kitchen: true, click: "More for Calamansi juice", fullPage: false },
  { name: "toparty-save-guest", path: "/p/mixed-everyday", dish: "Chicken adobo", click: "Recipe", fullPage: false },
  { name: "toparty-party", path: "/p/mixed-everyday", kitchen: true, narrow: true },
  { name: "kitchen-add", path: "/recipes", kitchen: true, click: "Add a recipe", fullPage: false },
  { name: "kitchen-add-pasted", path: "/recipes", kitchen: true, click: ["Add a recipe", "Paste a list"], fill: ["Ingredient list", pastedList], submit: "Read the list", scroll: ".hd-ingredient-rows", fullPage: false },
  { name: "kitchen-add-check", path: "/recipes", kitchen: true, click: "Add a recipe", fill: ["Link to the recipe (optional)", "soup"], submit: "Add recipe", scroll: ".hd-form > .hd-form-error", fullPage: false },
  { name: "kitchen-edit", path: "/recipes/adobo", kitchen: true, click: "Edit", fullPage: false },
  { name: "kitchen-edit-end", path: "/recipes/adobo", kitchen: true, click: "Edit", scroll: ".hd-photo-field", fullPage: false },
  { name: "kitchen-edit-discard", path: "/recipes/adobo", kitchen: true, click: "Edit", fill: ["Name", "Adobo"], press: "Escape", fullPage: false },
  { name: "shopping-kitchen", path: "/shopping", kitchen: "list", narrow: true },
  { name: "shopping-kitchen-fold", path: "/shopping", kitchen: "list", fullPage: false },
  { name: "shopping-kitchen-items", path: "/shopping", kitchen: "list", click: ["More for Onions", "Show 2 items", "More for Coffee", "More for Garlic"] },
  { name: "shopping-kitchen-home", path: "/shopping", kitchen: "list", click: "Show (3)" },
  { name: "shopping-kitchen-scrolled", path: "/shopping", kitchen: "list", scroll: ".hd-item:nth-child(5)", fullPage: false },
  { name: "shopping-kitchen-edit", path: "/shopping", kitchen: "list", click: ["More for Coffee", "Edit"], fullPage: false },
  { name: "shopping-kitchen-empty", path: "/shopping", kitchen: true, fullPage: false },
  { name: "calendar-week", path: "/calendar", kitchen: "list", narrow: true },
  { name: "calendar-week-fold", path: "/", kitchen: "list", fullPage: false },
  { name: "calendar-week-more", path: "/calendar", kitchen: "list", click: ["More for Pancit canton", "More for Chicken adobo", "More for Sinigang"], narrow: true },
  { name: "calendar-week-empty", path: "/calendar?day=2027-01-06", kitchen: "empty" },
  { name: "calendar-add", path: "/calendar", kitchen: "list", click: "Add to Tuesday", fullPage: false, narrow: true },
  { name: "calendar-add-typed", path: "/calendar", kitchen: "list", click: "Add to Tuesday", fill: ["Search a recipe or type a name", "garlic"], fullPage: false },
  { name: "calendar-add-recipe", path: "/calendar", kitchen: "list", click: ["Add to Tuesday", /^Leche flan/, "Dessert"], fullPage: false, narrow: true },
  { name: "calendar-title", path: "/calendar", kitchen: "list", click: ["More for Fruit salad", /^Title$/], fullPage: false, narrow: true },
  { name: "calendar-choose-day", path: "/calendar", kitchen: "list", click: "Choose a day for Garlic rice", fullPage: false, narrow: true },
  { name: "calendar-week-other", path: "/calendar?day=2027-01-06", kitchen: "list", fullPage: false, narrow: true },
  { name: "calendar-month", path: "/calendar", kitchen: "list", click: "Month", narrow: true },
  { name: "calendar-month-fold", path: "/calendar", kitchen: "list", click: ["Month", "Monday 28 December"], fullPage: false },
  { name: "calendar-month-arrow", path: "/calendar", kitchen: "list", click: ["Month", "Monday 28 December"], press: "ArrowUp", fullPage: false },
  { name: "calendar-month-other-day", path: "/calendar", kitchen: "list", click: ["Month", "Saturday 2 January"], fullPage: false },
  { name: "calendar-month-4", path: "/calendar?day=2027-02-01", kitchen: "list", click: "Month", narrow: true },
  { name: "calendar-month-6", path: "/calendar?day=2027-05-01", kitchen: "list", click: "Month", narrow: true },
  { name: "calendar-day", path: "/calendar/2026-12-28", kitchen: "list", narrow: true },
  { name: "calendar-day-party", path: "/calendar/2026-12-31", kitchen: "list", fullPage: false },
  { name: "sharing-owner", path: "/kitchen/sharing", kitchen: "list", narrow: true },
  { name: "sharing-alone", path: "/kitchen/sharing", kitchen: "sharing-none" },
  { name: "sharing-member", path: "/kitchen/sharing", kitchen: "member" },
  { name: "sharing-remove", path: "/kitchen/sharing", kitchen: "list", click: "Remove Rosa", fullPage: false },
  { name: "sharing-leave", path: "/kitchen/sharing", kitchen: "member", click: "Leave", fullPage: false },
  { name: "sharing-invited-shopping", path: "/shopping", kitchen: "invited", narrow: true },
  { name: "sharing-invited-recipes", path: "/recipes", kitchen: "invited" },
  { name: "sharing-invited-recipe", path: "/recipes/adobo", kitchen: "invited", fullPage: false },
  { name: "kitchen-cooking", path: "/recipes", kitchen: "list", click: "All", narrow: true },
  ...[["me", "sinigang"], ["kitchen", "flan"], ["everyone", "adobo"]].map(([level, id]) => (
    { name: `level-${level}`, path: `/recipes/${id}`, kitchen: true, scroll: ".hd-field .hd-segments", fullPage: false, narrow: true }
  )),
  { name: "level-list", path: "/recipes", kitchen: true, narrow: true },
  { name: "level-cooking", path: "/recipes", kitchen: "hidden" },
  { name: "level-welcome", path: "/recipes", kitchen: "shared" },
  { name: "level-privacy", path: "/privacy", kitchen: true },
  // The connection is lost once the page is there.
  { name: "offline-shopping", path: "/shopping", kitchen: "list", offline: true, click: "More for Garlic", narrow: true },
  { name: "offline-shopping-bistro", path: "/shopping", kitchen: "list", look: "bistro", offline: true },
  { name: "offline-shopping-recipebox", path: "/shopping", kitchen: "list", look: "recipebox", offline: true },
  { name: "kitchen-parties", path: "/parties", kitchen: true },
  { name: "kitchen-account", path: "/account", kitchen: true },
  { name: "kitchen-party", path: "/p/mixed", kitchen: true, fullPage: false },
  ...["mixed-everyday", "mixed"].flatMap((id) => [
    { name: `nav-two-${id}`, path: `/p/${id}`, kitchen: true, fullPage: false, narrow: true },
    { name: `nav-three-${id}`, path: `/p/${id}`, kitchen: true, admin: true, fullPage: false, narrow: true },
  ]),
  { name: "nav-home", path: "/", kitchen: true, admin: true, fullPage: false, narrow: true },
  { name: "nav-parties-admin", path: "/", admin: true, fullPage: false },
  { name: "nav-account", path: "/account", kitchen: true, admin: true, fullPage: false },
  { name: "nav-privacy", path: "/privacy", kitchen: true, fullPage: false },
  { name: "nav-admin-people", path: "/admin/people", kitchen: true, admin: true, fullPage: false, narrow: true },
  { name: "nav-admin-no-login", path: "/admin", signedOut: true, fullPage: false, narrow: true },
  { name: "admin-parties", path: "/admin" },
  { name: "admin-people", path: "/admin/people" },
  { name: "admin-people-rename", path: "/admin/people", click: "Rename", fullPage: false },
  { name: "admin-people-remove", path: "/admin/people", click: "Remove", fullPage: false },
  { name: "admin-people-kitchen-off", path: "/admin/people", person: "Rosa", uncheck: "Kitchen for Rosa", fullPage: false },
  { name: "admin-people-new-link-google", path: "/admin/people", person: "Marco", click: "New link", fullPage: false },
  { name: "admin-party", path: "/admin/parties/mixed" },
  { name: "admin-party-emails", path: "/admin/parties/mixed", scroll: ".hd-admin-emails", fullPage: false },
  { name: "not-found", path: "/nope" },
];

async function main() {
  try {
    await fetch(base);
  } catch {
    console.error(`No server at ${base.origin}. Start it with "npm run dev" first.`);
    process.exit(1);
  }

  await mkdir(outDir, { recursive: true });
  const browser = await chromium.launch({ channel: "msedge" });
  const external = new Set();
  let count = 0;

  try {
    for (const viewport of [...VIEWPORTS, ...NARROW_VIEWPORTS]) {
      const { name: viewportName, width, height, ...device } = viewport;
      for (const shot of SHOTS.filter((s) => (s.narrow || !NARROW_VIEWPORTS.includes(viewport)) && (!process.env.SHOTS_ONLY || s.name.startsWith(process.env.SHOTS_ONLY)))) {
        const context = await browser.newContext({
          viewport: { width, height },
          hasTouch: device.isMobile,
          reducedMotion: shot.reducedMotion ?? "no-preference",
          ...device,
        });
        const page = await context.newPage();
        if (process.env.SHOTS_DEBUG) page.on("console", (message) => message.type() === "error" && console.error(shot.name, message.text()));
        if (process.env.SHOTS_DEBUG) page.on("pageerror", (error) => console.error(shot.name, error.message));
        await page.route(new URL("/api/**", base).href, async (route) => {
          const [status, body] = answer(new URL(route.request().url()), shot);
          if (typeof body === "string") await route.fulfill({ status, body, contentType: "image/svg+xml" });
          else await route.fulfill({ status, json: body });
        });
        page.on("request", (request) => {
          const url = new URL(request.url());
          if (url.protocol.startsWith("http") && url.origin !== base.origin) external.add(url.origin);
        });
        await page.goto(new URL(shot.path, base).href, { waitUntil: "networkidle" });
        await page.evaluate(() => document.fonts.ready);
        if (shot.offline) await context.setOffline(true);
        if (shot.check) await page.getByRole("checkbox", { name: shot.check }).check();
        // Asks first, so the tick itself stays.
        if (shot.uncheck) await page.getByRole("checkbox", { name: shot.uncheck }).click();
        // With `dish`, buttons are looked up by their exact name inside that dish's row; with `section`, inside that course.
        const row = (name) => page.locator("li.hd-dish", { has: page.getByRole("heading", { name, exact: true }) });
        const scope = shot.person
          ? page.locator("li.hd-admin-row", { has: page.getByRole("heading", { name: shot.person, exact: true }) })
          : shot.dish
          ? row(shot.dish)
          : shot.section
            ? page.locator("section.hd-course", { has: page.getByRole("heading", { name: shot.section, exact: true }) })
            : page;
        for (const name of [shot.click ?? []].flat()) {
          // A click that opened a window: the next one is inside it.
          const inside = page.locator("dialog[open]").last();
          await ((await inside.count()) ? inside : scope).getByRole("button", { name, exact: Boolean(shot.dish) }).first().click();
          await page.waitForTimeout(100);
        }
        // `drag`: [dish, rows] holds that dish's handle and moves it by that many row heights, without letting go.
        if (shot.drag) {
          // In the middle of the screen, so the page does not scroll by itself near an edge.
          await row(shot.drag[0]).evaluate((element) => element.scrollIntoView({ block: "center" }));
          const box = await row(shot.drag[0]).locator(".hd-handle").boundingBox();
          const rowBox = await row(shot.drag[0]).boundingBox();
          const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
          await page.mouse.move(x, y);
          await page.mouse.down();
          await page.mouse.move(x, y + shot.drag[1] * rowBox.height, { steps: 8 });
          await page.waitForTimeout(100);
        }
        if (shot.fill) await page.getByLabel(shot.fill[0], { exact: true }).fill(shot.fill[1]);
        if (shot.submit) await page.getByRole("button", { name: shot.submit, exact: true }).click();
        if (shot.press) await page.keyboard.press(shot.press);
        if (shot.fill || shot.submit || shot.press) await page.waitForTimeout(150);
        // `scroll`: brings the first element matching this selector into view, e.g. inside a dialog.
        if (shot.scroll) await page.locator(shot.scroll).first().evaluate((element) => element.scrollIntoView({ block: "start" }));
        const file = path.join(outDir, `${shot.name}-${viewportName}.png`);
        await page.screenshot({ path: file, fullPage: shot.fullPage ?? true, animations: "disabled" });
        count++;
        await context.close();
      }
    }
  } finally {
    await browser.close();
  }

  console.log(`${count} screenshots in ${outDir}`);
  if (external.size > 0) {
    console.error(`Requests to other hosts: ${[...external].join(", ")}`);
    process.exit(1);
  }
}

// front-screens.mjs uses the made-up data above.
if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
