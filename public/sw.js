// Stores Handa's own files, so the shopping list opens without signal. Nothing
// about people: answers of the API never come here.
//
// Every built file has a name that changes with its content. So the stored page
// (index.html) is the version: once a newer one is stored with its scripts and
// styles, files it does not name are deleted. A page that is open keeps running
// the version it started with.

const STORE = "handa-1";
const PAGE = "/index.html";
const PAGE_WAIT_MS = 3000;

/** Always from the network: the API, logins, personal links, emails and the admin pages. */
const NEVER = /^\/(?:(?:api|auth|j|email)(?:\/|$)|admin)/;
/** Stored when a page uses them. Not the front page: it is large, and of no use without signal. */
const APP_FILE = /^\/(?:assets\/(?!front\/)|fonts\/)/;

function isHtml(response) {
  return (response.headers.get("Content-Type") ?? "").startsWith("text/html");
}

async function getFile(cache, path) {
  const stored = await cache.match(path, { ignoreVary: true });
  if (stored) return stored;
  const response = await fetch(path);
  if (response.ok && !isHtml(response)) await cache.put(path, response.clone());
  return response;
}

/** Stores this page as the current version, with the scripts and styles it needs. */
async function storePage(response) {
  if (!response.ok || response.redirected || !isHtml(response)) return;
  const html = await response.text();
  if (!html.includes('id="root"')) return;
  const cache = await caches.open(STORE);
  const stored = await cache.match(PAGE);
  if (stored && (await stored.text()) === html) return;

  const paths = [...html.matchAll(/(?:src|href)="(\/(?:assets|fonts)\/[^"]+)"/g)].map((match) => match[1]);
  const texts = await Promise.all(
    paths.map(async (path) => {
      const file = await getFile(cache, path);
      // Without all of them this version cannot run: keep the one before.
      if (!file.ok || isHtml(file)) throw new Error(`Not there: ${path}`);
      return /\.(?:js|css)$/.test(path) ? file.text() : "";
    }),
  );
  const headers = new Headers(response.headers);
  headers.delete("Content-Encoding");
  headers.delete("Content-Length");
  // Made anew, because the original also remembers the address it was asked for.
  await cache.put(PAGE, new Response(html, { headers }));

  const named = html + texts.join("");
  for (const { url } of await cache.keys()) {
    const { pathname } = new URL(url);
    if (pathname.startsWith("/assets/") && !named.includes(pathname.split("/").pop())) await cache.delete(url);
  }
}

/** Network first; the stored page when that fails or takes too long. */
async function openPage(network) {
  const tooLate = new Promise((resolve) => setTimeout(resolve, PAGE_WAIT_MS));
  const inTime = network.then(
    ({ response }) => (response.status < 500 ? response : undefined),
    () => undefined,
  );
  const cache = await caches.open(STORE);
  return (await Promise.race([inTime, tooLate])) ?? (await cache.match(PAGE)) ?? (await network).response;
}

self.addEventListener("install", (event) => {
  event.waitUntil(fetch("/", { cache: "no-cache" }).then(storePage));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) => Promise.all(names.filter((name) => name !== STORE).map((name) => caches.delete(name))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const { origin, pathname } = new URL(request.url);
  if (request.method !== "GET" || origin !== self.location.origin || NEVER.test(pathname)) return;
  if (request.mode === "navigate") {
    const network = fetch(request).then((response) => ({ response, copy: response.clone() }));
    event.waitUntil(network.then(({ copy }) => storePage(copy)).catch(() => undefined));
    event.respondWith(openPage(network));
  } else if (APP_FILE.test(pathname)) {
    event.respondWith(caches.open(STORE).then((cache) => getFile(cache, pathname)));
  }
});

// What a page had already loaded before it had a service worker.
self.addEventListener("message", (event) => {
  if (event.data?.type !== "store" || !Array.isArray(event.data.paths)) return;
  const paths = event.data.paths.filter((path) => typeof path === "string" && APP_FILE.test(path));
  event.waitUntil(caches.open(STORE).then((cache) => Promise.allSettled(paths.map((path) => getFile(cache, path)))));
});
