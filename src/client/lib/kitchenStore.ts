// The kitchen's state: the list, and the changes that are still being saved. It
// lives outside the pages, so a tick followed at once by "Parties" is saved and
// still there when coming back. No React or DOM types, so the tests can use it.

import type { KitchenResponse } from "../../shared/api";
import { currentTurn, dropAnswers, onForget } from "./answers";
import { Loader, type LoadState } from "./loader";

export type Apply = (view: KitchenResponse) => KitchenResponse;
export type WriteMethod = "POST" | "PATCH" | "PUT" | "DELETE";
export type Send = <T>(path: string, options?: { method?: WriteMethod; body?: unknown }) => Promise<T>;

export class KitchenStore {
  readonly #send: Send;
  readonly #loader: Loader<KitchenResponse>;
  readonly #listeners = new Set<() => void>();
  #waiting: readonly { apply: Apply }[] = [];
  #saving = 0;
  #queue: Promise<unknown> = Promise.resolve();
  #shown: LoadState<KitchenResponse>;
  #ownerId: string | null = null;

  constructor(send: Send) {
    this.#send = send;
    this.#loader = new Loader<KitchenResponse>("/api/kitchen", (path) => send(path));
    this.#shown = this.#loader.getState();
    this.#loader.subscribe(this.#update);
    // Also while no kitchen page is open.
    onForget(() => {
      this.#waiting = [];
      this.#ownerId = null;
      this.#loader.clear();
    });
  }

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
    }
    this.#shown = state.status === "ready" ? { status: "ready", data: this.#waiting.reduce((view, { apply }) => apply(view), state.data) } : state;
    for (const listener of [...this.#listeners]) listener();
  };

  /** While a kitchen page is open. Without one, nothing is ever asked. */
  start = (): (() => void) => this.#loader.start();

  /** Asks for the kitchen again, unless something is being saved: that answer is newer. */
  refresh = (): void => {
    if (this.#saving === 0) void this.#loader.reload();
  };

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
      if (turn === currentTurn()) this.#loader.set(view);
      return view;
    } catch (error) {
      done();
      this.#update();
      // Refused, so the kitchen is not what this page shows.
      const status = (error as { status?: unknown } | null)?.status;
      if (turn === currentTurn() && (status === 404 || status === 409)) void this.#loader.reload();
      throw error;
    }
  };
}
