// The last kitchen view and the ticks not sent yet, kept on this device in
// IndexedDB, so the shopping list works without signal. Everything names its
// person. Where the browser blocks storage, nothing is kept and nothing fails.

import type { KitchenResponse } from "../../shared/api";
import type { KitchenDisk, WaitingTick } from "./kitchenStore";

const NAME = "handa";
const VIEWS = "views";
const TICKS = "ticks";

let opened: Promise<IDBDatabase> | null = null;

/** The next one opens the database again, unless that already happened. */
function forget(connection: Promise<IDBDatabase>): void {
  if (opened === connection) opened = null;
}

function open(): Promise<IDBDatabase> {
  if (opened) return opened;
  const connection = new Promise<IDBDatabase>((resolve, reject) => {
    const request = window.indexedDB.open(NAME, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(VIEWS, { keyPath: "me.id" });
      request.result.createObjectStore(TICKS, { keyPath: "key" });
    };
    request.onsuccess = () => {
      // iPhones close it while Handa is in the background.
      request.result.onclose = () => forget(connection);
      resolve(request.result);
    };
    request.onerror = () => reject(request.error ?? new Error("No storage"));
  });
  opened = connection;
  connection.catch(() => forget(connection));
  return connection;
}

type Work<T> = (views: IDBObjectStore, ticks: IDBObjectStore) => T;

async function runOn<T>(connection: Promise<IDBDatabase>, work: Work<T>): Promise<T> {
  const db = await connection;
  return new Promise<T>((resolve, reject) => {
    const transaction = db.transaction([VIEWS, TICKS], "readwrite");
    const result = work(transaction.objectStore(VIEWS), transaction.objectStore(TICKS));
    transaction.oncomplete = () => resolve(result);
    transaction.onabort = () => reject(transaction.error ?? new Error("Not stored"));
  });
}

/**
 * Runs one transaction. Those started earlier finish earlier. When it fails, the
 * connection may have been closed without a word: once more on a new one. So
 * `work` must be safe to run twice.
 */
async function run<T>(work: Work<T>): Promise<T> {
  const connection = open();
  try {
    return await runOn(connection, work);
  } catch {
    forget(connection);
    return runOn(open(), work);
  }
}

function change(work: Work<void>): void {
  run(work).catch(() => {
    // Storage is unavailable or full: the list then only works with signal.
  });
}

export const kitchenDisk: KitchenDisk = {
  async load() {
    try {
      const [views, ticks] = await run((viewStore, tickStore) => [viewStore.getAll(), tickStore.getAll()] as const);
      return { views: views.result as KitchenResponse[], ticks: ticks.result as WaitingTick[] };
    } catch {
      return { views: [], ticks: [] };
    }
  },

  saveView(view) {
    change((views) => void views.put(view));
  },

  addTicks(added) {
    change((_, ticks) => {
      for (const tick of added) ticks.put(tick);
    });
  },

  removeTicks(sent) {
    change((_, ticks) => {
      for (const { key, id } of sent) {
        const found = ticks.get(key);
        // Ticked again since, perhaps in another tab: that one still has to go.
        found.onsuccess = () => {
          if ((found.result as WaitingTick | undefined)?.id === id) ticks.delete(key);
        };
      }
    });
  },

  keepOnly(personId) {
    change((views, ticks) => {
      if (personId === null) {
        views.clear();
        ticks.clear();
        return;
      }
      const people = views.getAllKeys();
      people.onsuccess = () => {
        for (const key of people.result) if (key !== personId) views.delete(key);
      };
      const all = ticks.getAll();
      all.onsuccess = () => {
        for (const tick of all.result as WaitingTick[]) if (tick.personId !== personId) ticks.delete(tick.key);
      };
    });
  },
};
