// Starts `public/sw.js`, which stores the app's own files for when there is no
// signal. Only in the built app: the dev server changes files under it.

const STORED = /^\/(assets|fonts)\//;

export function startServiceWorker(): void {
  if (!import.meta.env.PROD || !("serviceWorker" in navigator)) return;
  const start = async () => {
    await navigator.serviceWorker.register("/sw.js");
    const { active } = await navigator.serviceWorker.ready;
    // The first time, this page loaded its files before there was a service worker.
    const paths = performance
      .getEntriesByType("resource")
      .map((entry) => new URL(entry.name))
      .filter((url) => url.origin === window.location.origin && STORED.test(url.pathname))
      .map((url) => url.pathname);
    active?.postMessage({ type: "store", paths });
  };
  start().catch(() => {
    // Not allowed here, as in some private windows: Handa then needs a connection.
  });
}
