import { beforeEach, describe, expect, it } from "vitest";
import type { KitchenMark, KitchenResponse } from "../src/shared/api";
import { forgetAnswers, keepAnswer } from "../src/client/lib/answers";
import { KitchenStore, type KitchenDisk, type Send, type WaitingTick } from "../src/client/lib/kitchenStore";
import serviceWorker from "../public/sw.js?raw";
import { addPeople, adminJson, apiJson, linkToken, loginAs, openLink, siteRequest } from "./helpers";

const ana = { id: "ana", name: "Ana" };
const ben = { id: "ben", name: "Ben" };

class Refusal extends Error {
  constructor(readonly status: number) {
    super(String(status));
  }
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

const mark = (itemId: string, got = true): KitchenMark => ({ itemId, got });

/** A device that outlives the app: opening Handa again is a new store with the same disk. */
function device() {
  const views = new Map<string, KitchenResponse>();
  const ticks = new Map<string, WaitingTick>();
  const disk: KitchenDisk = {
    load: async () => ({ views: [...views.values()], ticks: [...ticks.values()] }),
    saveView: (view) => void views.set(view.me.id, view),
    addTicks: (added) => added.forEach((tick) => ticks.set(tick.key, tick)),
    removeTicks: (sent) => sent.forEach(({ key, id }) => ticks.get(key)?.id === id && ticks.delete(key)),
    keepOnly: (personId) => {
      for (const id of views.keys()) if (id !== personId) views.delete(id);
      for (const [key, tick] of ticks) if (tick.personId !== personId) ticks.delete(key);
    },
  };
  return { views, ticks, disk };
}

/** A server with one kitchen: rice, salt and eggs. */
function server(me = ana) {
  const got = new Map([["rice", false], ["salt", false], ["eggs", false]]);
  const state = { me, status: 200, loseAnswer: false, writes: [] as KitchenMark[][] };
  const view = () =>
    ({
      me: state.me,
      ownerId: "ana",
      today: "2099-01-01",
      meals: [],
      pantry: [],
      items: [...got].map(([id, isGot]) => ({ id, name: id, amount: null, gotBy: isGot ? state.me : null, gotAt: null })),
    }) as unknown as KitchenResponse;
  const send: Send = async <T>(path: string, options?: { body?: unknown }) => {
    await Promise.resolve();
    if (state.status !== 200) throw new Refusal(state.status);
    if (path === "/api/kitchen") return view() as T;
    const { marks, personId } = options!.body as { marks: { itemId: string; got: boolean }[]; personId: string };
    if (personId !== state.me.id) throw new Refusal(409);
    state.writes.push(marks);
    for (const one of marks) if (got.has(one.itemId)) got.set(one.itemId, one.got);
    if (state.loseAnswer) throw new Refusal(0);
    return { ...view(), skipped: marks.filter((one) => !got.has(one.itemId)) } as T;
  };
  return { got, state, send };
}

function gotIn(store: KitchenStore): string[] | string {
  const state = store.getState();
  return state.status === "ready" ? state.data.items.filter((item) => item.gotBy).map((item) => item.id) : state.status;
}

/** Handa was open with signal and is now closed. */
async function usedBefore() {
  const { disk, views, ticks } = device();
  const online = server();
  const store = new KitchenStore(online.send, disk);
  const stop = store.start();
  await settle();
  stop();
  forgetInMemory(disk);
  return { disk, views, ticks, ...online };
}

/** Closing Handa forgets what is in memory, not what is on the device. */
function forgetInMemory(disk: KitchenDisk): void {
  const { keepOnly } = disk;
  disk.keepOnly = () => undefined;
  forgetAnswers();
  disk.keepOnly = keepOnly;
}

beforeEach(forgetAnswers);

describe("shopping without signal", () => {
  it("shows the list kept on the device, and only when there is no answer", async () => {
    const { disk, state, send } = await usedBefore();
    state.status = 0;
    const store = new KitchenStore(send, disk);
    await store.open(null);
    expect(store.getState().status).toBe("loading");
    const stop = store.start();
    await settle();
    expect([gotIn(store), store.isOffline()]).toEqual([[], true]);
    state.status = 200;
    store.refresh();
    await settle();
    expect(store.isOffline()).toBe(false);
    stop();
  });

  it("keeps only the latest tick per ingredient, over closing Handa, and sends it when it opens", async () => {
    const { disk, ticks, state, send, got } = await usedBefore();
    state.status = 0;
    const store = new KitchenStore(send, disk);
    await store.open("ana");
    const stop = store.start();
    await settle();
    expect(await store.tick([mark("rice")])).toBe("waiting");
    expect(await store.tick([mark("salt")])).toBe("waiting");
    expect(await store.tick([mark("rice", false)])).toBe("waiting");
    expect(gotIn(store)).toEqual(["salt"]);
    expect([...ticks.values()].map((tick) => tick.mark)).toEqual([mark("rice", false), mark("salt")]);
    stop();
    forgetInMemory(disk);

    state.status = 200;
    // No kitchen page is open.
    await new KitchenStore(send, disk).open("ana");
    await settle();
    expect(state.writes).toEqual([[mark("rice", false), mark("salt")]]);
    expect(got.get("salt")).toBe(true);
    expect(ticks.size).toBe(0);
  });

  it("sends a tick again when its answer was lost", async () => {
    const { disk, ticks, state, send } = await usedBefore();
    const store = new KitchenStore(send, disk);
    const stop = store.start();
    await settle();
    state.loseAnswer = true;
    expect(await store.tick([mark("rice")])).toBe("waiting");
    expect(ticks.size).toBe(1);
    state.loseAnswer = false;
    store.refresh();
    await settle();
    expect(state.writes).toEqual([[mark("rice")], [mark("rice")]]);
    expect([ticks.size, gotIn(store), store.isOffline()]).toEqual([0, ["rice"], false]);
    stop();
  });

  it("does not lose a tick made while an older one for the same ingredient is on its way", async () => {
    const { disk, ticks, state, send, got } = await usedBefore();
    const store = new KitchenStore(send, disk);
    const stop = store.start();
    await settle();
    const first = store.tick([mark("rice")]);
    await Promise.resolve();
    await Promise.resolve();
    const second = store.tick([mark("rice", false)]);
    expect(gotIn(store)).toEqual([]);
    await Promise.all([first, second]);
    expect(state.writes.at(-1)).toEqual([mark("rice", false)]);
    expect([got.get("rice"), ticks.size]).toEqual([false, 0]);
    stop();
  });

  it.each([429, 503])("keeps a tick when the server cannot take it now (%i), and drops a refused one", async (status) => {
    const { disk, ticks, state, send } = await usedBefore();
    const store = new KitchenStore(send, disk);
    const stop = store.start();
    await settle();
    state.status = status;
    expect(await store.tick([mark("rice")])).toBe("waiting");
    expect(ticks.size).toBe(1);
    state.status = 400;
    await expect(store.tick([mark("salt")])).rejects.toMatchObject({ status: 400 });
    expect([ticks.size, gotIn(store)]).toEqual([0, []]);
    stop();
  });

  it("says when an ingredient is gone, and drops its tick", async () => {
    const { disk, ticks, send } = await usedBefore();
    const store = new KitchenStore(send, disk);
    const stop = store.start();
    await settle();
    expect(await store.tick([mark("sugar")])).toBe("gone");
    expect(ticks.size).toBe(0);
    stop();
  });
});

describe("what is kept on the device", () => {
  async function withWaitingTick() {
    const used = await usedBefore();
    used.state.status = 0;
    const store = new KitchenStore(used.send, used.disk);
    await store.open("ana");
    const stop = store.start();
    await settle();
    await store.tick([mark("rice")]);
    return { ...used, store, stop };
  }

  it("is deleted on logout", async () => {
    const { store, stop, views, ticks } = await withWaitingTick();
    stop();
    forgetAnswers();
    expect([views.size, ticks.size, store.isStored(), gotIn(store)]).toEqual([0, 0, false, "error"]);
  });

  it("is deleted as soon as an answer names someone else, on any page", async () => {
    const { disk, stop, views, ticks, send, state } = await withWaitingTick();
    stop();
    forgetInMemory(disk);
    const store = new KitchenStore(send, disk);
    keepAnswer("/api/me", { me: ben });
    await store.open(null);
    await settle();
    expect([views.size, ticks.size, store.isStored()]).toEqual([0, 0, false]);
    expect(state.writes).toEqual([]);
  });

  it("is never shown to who logged in since, also without any answer", async () => {
    const { disk, stop, views, ticks, send } = await withWaitingTick();
    stop();
    forgetInMemory(disk);
    const store = new KitchenStore(send, disk);
    await store.open("ben");
    const leave = store.start();
    await settle();
    expect([views.size, ticks.size, store.isStored(), gotIn(store)]).toEqual([0, 0, false, "error"]);
    leave();
  });

  it("is deleted when the kitchen is no longer there", async () => {
    const { store, stop, views, ticks, state } = await withWaitingTick();
    state.status = 404;
    store.refresh();
    await settle();
    expect([views.size, ticks.size, gotIn(store)]).toEqual([0, 0, "error"]);
    stop();
  });
});

describe("the server", () => {
  it("refuses ticks of someone else than who is logged in", async () => {
    const [one, other] = await addPeople("Ana", "Ben");
    for (const person of [one!, other!]) await adminJson(`/people/${person.id}/kitchen`, { method: "PUT" });
    const cookie = await loginAs(one!);
    const { items } = await apiJson<KitchenResponse>("/kitchen/items", { method: "POST", cookie, body: { name: "Rice" } });
    const put = (personId: string) => siteRequest("/api/kitchen/got", { method: "PUT", cookie, body: { marks: [mark(items[0]!.id)], personId } });
    const refused = await put(other!.id);
    expect([refused.status, await refused.json()]).toEqual([409, { error: "other_person" }]);
    expect((await apiJson<KitchenResponse>("/kitchen", { cookie })).items[0]!.gotBy).toBeNull();
    expect((await put(one!.id)).status).toBe(200);
  });

  it("writes down who logged in, readable for the app, until logout", async () => {
    const [one] = await addPeople("Ana");
    const line = (res: Response) => res.headers.getSetCookie().find((cookie) => cookie.startsWith("handa_person="));
    const res = await openLink(await linkToken(one!.id));
    expect(line(res)).toMatch(new RegExp(`^handa_person=${one!.id};`));
    expect(line(res)).not.toMatch(/HttpOnly|Domain/i);
    const out = await siteRequest("/api/logout", { method: "POST", cookie: await loginAs(one!), body: {} });
    expect(line(out)).toMatch(/^handa_person=;.*Max-Age=0/i);
  });
});

describe("the service worker", () => {
  const rule = (name: string) => new RegExp(new RegExp(`const ${name} = /(.+)/;`).exec(serviceWorker)![1]!);

  it.each(["/api/kitchen", "/auth/google/start", "/j/token", "/email/stop", "/admin", "/admin/people"])("never touches %s", (path) => {
    expect(rule("NEVER").test(path)).toBe(true);
  });

  it.each(["/", "/shopping", "/account", "/p/junk"])("opens %s without signal", (path) => {
    expect(rule("NEVER").test(path)).toBe(false);
  });

  it("stores the app's files, not the front page or anything else", () => {
    const stored = (path: string) => rule("APP_FILE").test(path);
    expect(["/assets/index-a.js", "/fonts/a.woff2"].filter(stored)).toHaveLength(2);
    expect(["/assets/front/FrontPage-a.js", "/icon.svg", "/api/kitchen", "/x/assets/a.js"].filter(stored)).toEqual([]);
  });
});
