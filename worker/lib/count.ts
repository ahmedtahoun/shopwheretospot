// Test aid (COUNT_QUERIES=1 only): counts what one request uses against the free plan's per-request limits,
// 50 D1 queries (a batch counts once) and 50 outside fetches, including work done after the reply (waitUntil).
// One line per request goes to the log: [count] {"path":…,"d1":…,"fetch":…}. Off in production.

export function withCounting<E extends { DB: D1Database }>(env: E, ctx: ExecutionContext, label: string): { env: E; ctx: ExecutionContext; done(): void } {
  const n = { d1: 0, fetch: 0 };
  const stmt = (st: D1PreparedStatement): D1PreparedStatement => new Proxy(st, {
    get(t, k) {
      const v = Reflect.get(t, k);
      if (typeof v !== 'function') return v;
      if (k === 'bind') return (...a: unknown[]) => stmt(v.apply(t, a));
      if (['first', 'all', 'run', 'raw'].includes(String(k))) return (...a: unknown[]) => { n.d1++; return v.apply(t, a); };
      return v.bind(t);
    },
  });
  const db = new Proxy(env.DB, {
    get(t, k) {
      const v = Reflect.get(t, k);
      if (k === 'prepare') return (sql: string) => stmt(v.call(t, sql));
      if (k === 'batch') return (list: D1PreparedStatement[]) => { n.d1++; return v.call(t, list); };
      if (k === 'exec') return (sql: string) => { n.d1++; return v.call(t, sql); };
      return typeof v === 'function' ? v.bind(t) : v;
    },
  });
  // Local tests run one request at a time, so swapping the global fetch for the request is safe there.
  const realFetch = globalThis.fetch;
  globalThis.fetch = ((...a: Parameters<typeof fetch>) => { n.fetch++; return realFetch(...a); }) as typeof fetch;
  const pending: Promise<unknown>[] = [];
  const c = { waitUntil: (p: Promise<unknown>) => { pending.push(p); ctx.waitUntil(p); }, passThroughOnException: () => ctx.passThroughOnException(), props: (ctx as { props?: unknown }).props } as ExecutionContext;
  const done = () => {
    // Work added while earlier work runs is waited for too.
    const settle = async () => { let seen = -1; while (seen !== pending.length) { seen = pending.length; await Promise.allSettled(pending.slice()); } };
    ctx.waitUntil(settle().then(() => { globalThis.fetch = realFetch; console.log('[count] ' + JSON.stringify({ path: label, ...n })); }));
  };
  // Swapped in place so modules holding onto env (or the Shop's db) see the counting copy.
  return { env: { ...env, DB: db }, ctx: c, done };
}
