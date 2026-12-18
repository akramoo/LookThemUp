import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../src/app/create.js';
import type { LookThemUp } from '../src/app/lookthemup.js';
import { FileConfig, type AppConfig } from '../src/config/index.js';
import type { FetchLike } from '../src/extraction/http.js';
import { silentLogger } from '../src/logging/index.js';
import type { Provider } from '../src/providers/types.js';
import { Storage } from '../src/storage/db.js';

export function testConfig(over: Partial<AppConfig> = {}): AppConfig {
  const base = FileConfig.parse({});
  return {
    ...base,
    dataDir: mkdtempSync(join(tmpdir(), 'ltu-')),
    logLevel: 'silent',
    userAgent: 'LookThemUp-test',
    credentials: {},
    web: { requestsPerSecondPerHost: 1000, maxBytes: 2_000_000 },
    ...over,
    providers: Object.fromEntries(
      ['recherche-entreprises', 'inpi', 'wikidata'].map((id) => [id, { enabled: true, requestsPerSecond: 1000, concurrency: 8, maxRetries: 0, ...(over.providers?.[id] ?? {}) }]),
    ),
    cache: { enabled: false, ttlHours: 24, ...(over.cache ?? {}) },
  };
}

export function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
}

export function html(body: string, status = 200): Response {
  return new Response(body, { status, headers: { 'content-type': 'text/html; charset=utf-8' } });
}

type Handler = (url: URL, init?: RequestInit) => Response | Promise<Response>;

/** Routes requests by URL substring/regex. Unmatched requests fail loudly. Records every call. */
export function fakeFetch(routes: Array<[string | RegExp, Handler]>): FetchLike & { calls: string[] } {
  const calls: string[] = [];
  const f = (async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    calls.push(url.toString());
    for (const [m, h] of routes) {
      if (typeof m === 'string' ? url.toString().includes(m) : m.test(url.toString())) return h(url, init);
    }
    throw new Error(`fakeFetch: no route for ${url}`);
  }) as FetchLike & { calls: string[] };
  f.calls = calls;
  return f;
}

export function makeApp(o: { fetch?: FetchLike; providers?: Provider[]; config?: Partial<AppConfig> } = {}): LookThemUp {
  return createApp({ config: testConfig(o.config), storage: Storage.inMemory(), logger: silentLogger(), fetch: o.fetch, providers: o.providers });
}
