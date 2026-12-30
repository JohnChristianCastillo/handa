// The kitchen's state: the list, and the changes that are still being saved. It
// lives outside the pages, so a tick followed at once by "Parties" is saved and
// still there when coming back. The last view and the ticks not sent yet are also
// kept on the device, for shopping without signal. No React or DOM types, so the
// tests can use it.

import type { KitchenGotResponse, KitchenMark, KitchenResponse } from "../../shared/api";
import { brusselsParts } from "../../shared/dates";
import { LIMITS } from "../../shared/rules";
import { currentTurn, dropAnswers, onForget, onPerson } from "./answers";
import { markKey, withMarks } from "./kitchen";
import { Loader, type LoadState } from "./loader";

export type Apply = (view: KitchenResponse) => KitchenResponse;
export type WriteMethod = "POST" | "PATCH" | "PUT" | "DELETE";
export type Send = <T>(path: string, options?: { method?: WriteMethod; body?: unknown; timeout?: number }) => Promise<T>;

/** A tick the server has not confirmed yet. */
export interface WaitingTick {
  /** What was ticked: only the latest tick for it waits. */
  key: string;
  /** Different for every tick, so an answer never removes a newer one. */
  id: string;
  personId: string;
  mark: KitchenMark;
  at: number;
}

/** What stays on the device. Writing never fails: without storage nothing is kept. */
export interface KitchenDisk {
  load(): Promise<{ views: KitchenResponse[]; ticks: WaitingTick[] }>;
  saveView(view: KitchenResponse): void;
  addTicks(ticks: readonly WaitingTick[]): void;
  /** Only those that were not replaced by a newer tick. */
  removeTicks(ticks: readonly WaitingTick[]): void;
  /** Deletes what belongs to anyone else; null: everything. */
  keepOnly(personId: string | null): void;
}

/** waiting: kept on this device until there is a connection. gone: that ingredient is no longer there. */
export type TickResult = "saved" | "waiting" | "gone";

/** After this long without an answer, the list kept on the device shows. */
export const SLOW_MS = 3000;
/** After this long a request counts as lost. A tick can safely be sent twice. */
const TIMEOUT_MS = 10_000;

function statusOf(error: unknown): number | undefined {
  const status = (error as { status?: unknown } | null | undefined)?.status;
  return typeof status === "number" ? status : undefined;
}

/** No connection, or a server that cannot answer now. */
function isUnreachable(error: unknown): boolean {
  const status = statusOf(error);
  return status === 0 || (status !== undefined && status >= 500);
}

export class KitchenStore {
  readonly #send: Send;
  readonly #loader: Loader<KitchenResponse>;
  readonly #listeners = new Set<() => void>();
  #waiting: readonly { apply: Apply }[] = [];
  #saving = 0;
  #queue: Promise<unknown> = Promise.resolve();
  #shown: LoadState<KitchenResponse>;
  #ownerId: string | null = null;
  readonly #disk: KitchenDisk | null;
  /** The last view the server sent, from this device when Handa was just opened. */
  #stored: KitchenResponse | null = null;
  #ticks = new Map<string, WaitingTick>();
  /** Who is logged in; undefined while no answer has said so. */
  #person: string | null | undefined;
  #offline = false;
  /** Sending the ticks, planned but not started: a tick made now goes along. */
  #nextSend: Promise<{ gone: Set<string>; error?: unknown }> | null = null;

  constructor(send: Send, disk: KitchenDisk | null = null) {
    this.#send = send;
    this.#disk = disk;
    this.#loader = new Loader<KitchenResponse>("/api/kitchen", (path) => this.#ask(path));
    this.#shown = this.#loader.getState();
    this.#loader.subscribe(this.#update);
    // Also while no kitchen page is open.
    onForget(() => {
      this.#waiting = [];
      this.#ownerId = null;
      this.#loader.clear();
    });
    onPerson((id) => {
      this.#person = id;
      this.#forgetOthers(id);
      // Only what came from the device can be showing; an answer is cleared by `onForget`.
      if (this.#loader.getState().status !== "ready") this.#update();
    });
  }

  /** Nothing on this device, or in memory, of anyone but this person. */
  #forgetOthers(id: string | null): void {
    if (this.#stored?.me.id !== id) this.#stored = null;
    for (const [key, tick] of this.#ticks) if (tick.personId !== id) this.#ticks.delete(key);
    this.#disk?.keepOnly(id);
  }

  /**
   * Once, when the app starts: takes what this device kept, and sends the ticks
   * that waited. `loggedIn` is who logged in here last, as far as is known.
   */
  open = async (loggedIn: string | null): Promise<void> => {
    if (!this.#disk) return;
    const { views, ticks } = await this.#disk.load();
    if (views.length === 0 && ticks.length === 0) return;
    // An answer that came meanwhile knows best.
    const person = this.#person !== undefined ? this.#person : (loggedIn ?? (views.length === 1 ? views[0]!.me.id : null));
    this.#forgetOthers(person);
    this.#stored ??= views.find((view) => view.me.id === person) ?? null;
    for (const tick of ticks) if (tick.personId === person && !this.#ticks.has(tick.key)) this.#ticks.set(tick.key, tick);
    this.#update();
    this.sendWaiting();
  };

  /** Asks for the kitchen, and notices when that does not work. */
  #ask = async (path: string): Promise<KitchenResponse> => {
    const slow = setTimeout(() => {
      // A page that already shows the list just waits.
      if (this.#loader.getState().status !== "ready") this.lostSignal();
    }, SLOW_MS);
    try {
      const view = await this.#send<KitchenResponse>(path, { timeout: TIMEOUT_MS });
      this.#offline = false;
      return view;
    } catch (error) {
      if (isUnreachable(error)) this.lostSignal();
      throw error;
    } finally {
      clearTimeout(slow);
    }
  };

  /** No connection: from now on the list kept on this device will do. */
  lostSignal = (): void => {
    this.#offline = true;
    this.#update();
  };

  isOffline = (): boolean => this.#offline;

  isStored = (): boolean => this.#stored !== null;

  /** The kitchen as it will be once everything being saved is saved. */
  getState = (): LoadState<KitchenResponse> => this.#shown;

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  };

  #update = (): void => {
    const state = this.#loader.getState();
    if (state.status === "ready") {
      // I joined or left a kitchen: what is kept of the other one is no longer mine to see.
      const { ownerId } = state.data;
      if (this.#ownerId !== null && this.#ownerId !== ownerId) {
        dropAnswers("/api/kitchen/");
        dropAnswers("/api/recipes");
      }
      this.#ownerId = ownerId;
      if (this.#stored !== state.data) {
        this.#stored = state.data;
        this.#disk?.saveView(state.data);
      }
    } else if (state.status === "error" && (this.#stored || this.#ticks.size > 0) && [401, 403, 404].includes(statusOf(state.error) ?? 0)) {
      // No kitchen any more.
      this.#forgetOthers(null);
    }
    const view = this.#known(state);
    this.#shown = view ? { status: "ready", data: this.#withChanges(view) } : state;
    for (const listener of [...this.#listeners]) listener();
  };

  /** The server's last view: the one of this session, or without signal the one on this device. */
  #known(state: LoadState<KitchenResponse>): KitchenResponse | null {
    if (state.status === "ready") return state.data;
    if (!this.#offline || !this.#stored) return null;
    // It may be from yesterday, and past meals do not count.
    const { date } = brusselsParts(Date.now());
    return date > this.#stored.today ? { ...this.#stored, today: date } : this.#stored;
  }

  #withChanges(view: KitchenResponse): KitchenResponse {
    const changed = this.#waiting.reduce((now, { apply }) => apply(now), view);
    const ticks = [...this.#ticks.values()];
    if (ticks.length === 0) return changed;
    return withMarks(changed, ticks.map(({ mark }) => mark), Math.max(...ticks.map(({ at }) => at)));
  }

  /** While a kitchen page is open. Without one, nothing is ever asked. */
  start = (): (() => void) => this.#loader.start();

  /** Asks for the kitchen again, unless something is being saved: that answer is newer. */
  refresh = (): void => {
    if (this.#saving > 0) return;
    if (this.#ticks.size > 0) void this.#sendTicks();
    else void this.#loader.reload();
  };

  /** Sends the ticks that waited for a connection. Asks nothing when there are none. */
  sendWaiting = (): void => {
    if (this.#saving === 0 && this.#ticks.size > 0) void this.#sendTicks();
  };

  /** Ticks at once, also on this device, and sends it now or when that works again. Throws when it was refused. */
  tick = async (marks: readonly KitchenMark[]): Promise<TickResult> => {
    const { me } = this.#shown.status === "ready" ? this.#shown.data : {};
    if (!me) return "gone";
    const at = Date.now();
    const mine = marks.map((mark): WaitingTick => ({ key: markKey(mark), id: `${at}-${Math.random()}`, personId: me.id, mark, at }));
    for (const tick of mine) this.#ticks.set(tick.key, tick);
    this.#disk?.addTicks(mine);
    this.#update();
    const { gone, error } = await this.#sendTicks();
    if (error !== undefined) throw error;
    if (mine.some(({ id }) => gone.has(id))) return "gone";
    return mine.some(({ key, id }) => this.#ticks.get(key)?.id === id) ? "waiting" : "saved";
  };

  /** Sends all waiting ticks, after the changes before them. Never throws. */
  #sendTicks(): Promise<{ gone: Set<string>; error?: unknown }> {
    if (this.#nextSend) return this.#nextSend;
    this.#saving++;
    const sending = this.#queue.then(async () => {
      this.#nextSend = null;
      try {
        return await this.#sendNow();
      } finally {
        this.#saving--;
      }
    });
    this.#nextSend = sending;
    this.#queue = sending;
    return sending;
  }

  async #sendNow(): Promise<{ gone: Set<string>; error?: unknown }> {
    const gone = new Set<string>();
    const all = [...this.#ticks.values()];
    for (let start = 0; start < all.length; start += LIMITS.marksPerRequest) {
      const batch = all.slice(start, start + LIMITS.marksPerRequest);
      const turn = currentTurn();
      try {
        // The server refuses ticks of anyone but who is logged in.
        const body = { marks: batch.map(({ mark }) => mark), personId: batch[0]!.personId };
        const { skipped, ...view } = await this.#send<KitchenGotResponse>("/api/kitchen/got", { method: "PUT", body, timeout: TIMEOUT_MS });
        if (turn !== currentTurn()) return { gone };
        this.#offline = false;
        this.#drop(batch);
        const missing = new Set(skipped.map(markKey));
        for (const { key, id } of batch) if (missing.has(key)) gone.add(id);
        this.#loader.set(view);
      } catch (error) {
        if (turn !== currentTurn()) return { gone };
        if (isUnreachable(error)) {
          this.lostSignal();
          return { gone };
        }
        // Too many at once: they go with the next refresh.
        if (statusOf(error) === 429) return { gone };
        this.#drop(batch);
        this.#update();
        if (statusOf(error) === 404 || statusOf(error) === 409) void this.#loader.reload();
        return { gone, error };
      }
    }
    return { gone };
  }

  /** These arrived, or never will. */
  #drop(ticks: readonly WaitingTick[]): void {
    for (const { key, id } of ticks) if (this.#ticks.get(key)?.id === id) this.#ticks.delete(key);
    this.#disk?.removeTicks(ticks);
  }

  /**
   * Saves a change, after the ones before it, so an older answer never replaces a
   * newer one. `apply` shows it at once. Throws when it could not be saved.
   */
  change = async <T extends KitchenResponse>(path: string, method: WriteMethod, body?: unknown, apply?: Apply): Promise<T> => {
    const turn = currentTurn();
    this.#saving++;
    const mine = apply && { apply };
    if (mine) {
      this.#waiting = [...this.#waiting, mine];
      this.#update();
    }
    const done = () => {
      this.#saving--;
      this.#waiting = this.#waiting.filter((one) => one !== mine);
    };
    const answer = this.#queue.then(() => {
      // Never save for the next person what the previous one ticked.
      if (turn !== currentTurn()) throw new Error("Someone else is logged in now");
      return this.#send<T>(`/api/kitchen${path}`, { method, body });
    });
    this.#queue = answer.catch(() => undefined);
    try {
      const view = await answer;
      done();
      this.#offline = false;
      if (turn === currentTurn()) this.#loader.set(view);
      return view;
    } catch (error) {
      done();
      const status = statusOf(error);
      if (status === 0) this.#offline = true;
      this.#update();
      // Refused, so the kitchen is not what this page shows.
      if (turn === currentTurn() && (status === 404 || status === 409)) void this.#loader.reload();
      throw error;
    }
  };
}
