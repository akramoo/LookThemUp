import { describe, expect, it } from 'vitest';
import { fakeFetch, json, makeApp } from '../helpers.js';

const WIKIDATA = 'wikidata';

describe('provider rate limits', () => {
  const route = fakeFetch([['query.wikidata.org', () => json({ results: { bindings: [] } })]]);

  it('list_providers reports the limit the Provider runs at', async () => {
    const app = makeApp({ fetch: route, config: { providers: { [WIKIDATA]: { enabled: true, requestsPerSecond: 20, concurrency: 5 } } } });
    const reported = app.listProviders().find((p) => p.id === WIKIDATA)!.rateLimit;
    expect(reported).toMatchObject({ requestsPerSecond: 20, concurrency: 5 });

    const provider = app.deps.providers.find((p) => p.descriptor.id === WIKIDATA)!;
    const started = Date.now();
    await Promise.all([1, 2, 3, 4].map(() => provider.checkConnection()));
    // 4 requests at 20 per second are spaced 50 ms apart: the last one starts 150 ms after the first.
    // At the descriptor's 2 per second they would take 1.5 s, so the upper bound shows the override is in force.
    const elapsed = Date.now() - started;
    expect(elapsed).toBeGreaterThanOrEqual(120);
    expect(elapsed).toBeLessThan(1000);
  });

  it('reports the descriptor limit when nothing overrides it', () => {
    const app = makeApp({ fetch: route, config: { providers: { [WIKIDATA]: { enabled: true, requestsPerSecond: undefined, concurrency: undefined } } } });
    const provider = app.deps.providers.find((p) => p.descriptor.id === WIKIDATA)!;
    const reported = app.listProviders().find((p) => p.id === WIKIDATA)!.rateLimit;
    expect(reported).toEqual(provider.descriptor.rateLimit);
  });
});
