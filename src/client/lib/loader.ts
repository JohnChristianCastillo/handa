// One API address and what is known of it: what `useApiData` and the kitchen are
// made of. No React or DOM types, so the tests can use it.

import { currentTurn, dropAnswer, keepAnswer, keptAnswer, onForget } from "./answers";

export type LoadState<T> = { status: "loading" } | { status: "ready"; data: T } | { status: "error"; error: unknown };

/** True for an answer that means: this is no longer mine to see. */
function isGone(error: unknown): boolean {
  const status = (error as { status?: unknown } | null | undefined)?.status;
  return status === 401 || status === 403 || status === 404;
}

export class Loader<T> {
  readonly path: string;
  readonly #get: (path: string) => Promise<T>;
  readonly #listeners = new Set<() => void>();
  #state: LoadState<T> = { status: "loading" };
  #request = 0;
  #turn = currentTurn();

  /** Starts with the kept answer when there is one, unless only a fresh one will do. */
  constructor(path: string, get: (path: string) => Promise<T>, fresh = false) {
    this.path = path;
    this.#get = get;
    const data = fresh ? undefined : keptAnswer<T>(path);
    if (data !== undefined) this.#state = { status: "ready", data };
  }

  getState = (): LoadState<T> => this.#state;

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  };

  #show(state: LoadState<T>): void {
    this.#state = state;
    for (const listener of [...this.#listeners]) listener();
  }

  /** While a page shows this: asks now, and again when someone else turns out to be logged in. */
  start = (): (() => void) => {
    if (this.#state.status === "error") this.#show({ status: "loading" });
    const stop = onForget(() => {
      this.clear();
      void this.reload();
    });
    void this.reload();
    return () => {
      stop();
      // An answer still on its way may be older than what the next page asks.
      this.#request++;
    };
  };

  /** Asks again. What is shown stays until the answer, and also when that fails, unless it is no longer mine to see. */
  reload = async (): Promise<void> => {
    const id = ++this.#request;
    try {
      const data = await this.#get(this.path);
      if (id === this.#request) this.set(data);
    } catch (error) {
      if (id !== this.#request) return;
      if (isGone(error)) dropAnswer(this.path);
      else if (this.#state.status === "ready") return;
      this.#show({ status: "error", error });
    }
  };

  /** Takes the fresh state that a write returned, also when its page was left meanwhile. */
  set = (data: T): void => {
    // Asked for someone who logged out since.
    if (this.#turn !== currentTurn()) return;
    keepAnswer(this.path, data);
    this.#turn = currentTurn();
    // Any answer still on its way is older than this.
    this.#request++;
    this.#show({ status: "ready", data });
  };

  /** Forgets what is shown: it was about someone else. */
  clear = (): void => {
    this.#turn = currentTurn();
    this.#request++;
    this.#show({ status: "loading" });
  };
}
