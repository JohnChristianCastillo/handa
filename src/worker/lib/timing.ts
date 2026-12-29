import type { MiddlewareHandler } from "hono";

/**
 * Counts the time during which at least one query is under way. Queries that run
 * side by side count once, so this is what the databases add to an answer.
 */
class WaitClock {
  waited = 0;
  #running = 0;
  #since = 0;

  watch = async <T>(query: () => Promise<T>): Promise<T> => {
    if (this.#running++ === 0) this.#since = Date.now();
    try {
      return await query();
    } finally {
      if (--this.#running === 0) this.waited += Date.now() - this.#since;
    }
  };
}

/** The same database, with every query watched by the clock. */
function timed(db: D1Database, { watch }: WaitClock): D1Database {
  // A batch needs the real statements back.
  const real = new WeakMap<D1PreparedStatement, D1PreparedStatement>();
  const wrap = (statement: D1PreparedStatement): D1PreparedStatement => {
    const wrapped = new Proxy(statement, {
      get(target, key) {
        if (key === "bind") return (...values: unknown[]) => wrap(target.bind(...values));
        const value: unknown = Reflect.get(target, key, target);
        if (typeof value !== "function") return value;
        return (...args: unknown[]) => watch(() => Reflect.apply(value, target, args) as Promise<unknown>);
      },
    });
    real.set(wrapped, statement);
    return wrapped;
  };
  return new Proxy(db, {
    get(target, key) {
      if (key === "prepare") return (sql: string) => wrap(target.prepare(sql));
      if (key === "batch") {
        return (statements: D1PreparedStatement[]) => watch(() => target.batch(statements.map((one) => real.get(one) ?? one)));
      }
      const value: unknown = Reflect.get(target, key, target);
      return typeof value === "function" ? (value.bind(target) as unknown) : value;
    },
  });
}

/**
 * Says in the browser's network panel why an answer was slow: the total time and
 * the part spent waiting for the databases, in milliseconds. Only numbers.
 */
export const serverTiming: MiddlewareHandler<{ Bindings: Env }> = async (c, next) => {
  const start = Date.now();
  const clock = new WaitClock();
  // A copy: the bindings are shared with other requests.
  c.env = { ...c.env, DB: timed(c.env.DB, clock), PEOPLE: timed(c.env.PEOPLE, clock) };
  await next();
  c.res.headers.set("Server-Timing", `total;dur=${Date.now() - start}, db;dur=${clock.waited}`);
};
