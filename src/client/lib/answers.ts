// The last answer per API address, so a page that was open before shows at once
// while it asks again. In memory only, and only for one person: everything goes
// when someone logs out or an answer names someone else. No DOM types, so the
// tests can use it.

/** The most answers kept; the one not used for the longest time goes first. */
export const MOST_KEPT = 40;

const kept = new Map<string, { data: unknown; at: number }>();
const listeners = new Set<() => void>();
const personListeners = new Set<(id: string | null) => void>();
/** The person the answers are for, once one of them said so. */
let person: string | null = null;
let turn = 0;

/** Goes up whenever everything is forgotten: what was asked in an earlier turn may be about someone else. */
export function currentTurn(): number {
  return turn;
}

/** Calls back when everything known is about someone who is no longer here. */
export function onForget(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** Calls back with who is logged in as soon as an answer says so, and with null when nobody is. */
export function onPerson(listener: (id: string | null) => void): () => void {
  personListeners.add(listener);
  return () => void personListeners.delete(listener);
}

function tellPerson(id: string | null): void {
  for (const listener of [...personListeners]) listener(id);
}

function startAgain(): void {
  turn++;
  for (const listener of [...listeners]) listener();
}

/** Nobody is logged in any more. */
export function forgetAnswers(): void {
  kept.clear();
  tellPerson(null);
  // Only when there was someone: the pages ask again now, and "not logged in" must not start that over.
  if (person === null) return;
  person = null;
  startAgain();
}

function personIn(data: unknown): string | null {
  const id = (data as { me?: { id?: unknown } } | null | undefined)?.me?.id;
  return typeof id === "string" ? id : null;
}

export function keepAnswer(path: string, data: unknown): void {
  const named = personIn(data);
  if (named !== null && named !== person) {
    const other = person !== null;
    person = named;
    if (other) kept.clear();
    tellPerson(named);
    if (other) {
      startAgain();
    }
  }
  kept.delete(path);
  kept.set(path, { data, at: Date.now() });
  if (kept.size > MOST_KEPT) kept.delete(kept.keys().next().value!);
}

/** The last answer from this address, or undefined. The server's clock in it (`now`) has run on since. */
export function keptAnswer<T>(path: string): T | undefined {
  const found = kept.get(path);
  if (!found) return undefined;
  kept.delete(path);
  kept.set(path, found);
  const data = found.data as T;
  const { now } = (data ?? {}) as { now?: unknown };
  return typeof now === "number" ? { ...data, now: now + Date.now() - found.at } : data;
}

/** Changes a kept answer to what a write made of it. Nothing when it is not kept. */
export function changeAnswer<T>(path: string, change: (data: T) => T): void {
  const found = kept.get(path);
  if (found) found.data = change(found.data as T);
}

export function dropAnswer(path: string): void {
  kept.delete(path);
}

/** Drops every address that starts like this. */
export function dropAnswers(start: string): void {
  for (const path of [...kept.keys()]) if (path.startsWith(start)) kept.delete(path);
}
