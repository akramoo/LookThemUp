import { describe, expect, it } from 'vitest';
import { LookThemUpError } from '../../src/core/errors.js';
import { HttpClient, parseRetryAfter } from '../../src/extraction/http.js';
import { RateLimiter } from '../../src/extraction/rate-limiter.js';
import { silentLogger } from '../../src/logging/index.js';
import { Storage } from '../../src/storage/db.js';
import { fakeFetch, json } from '../helpers.js';

function client(fetch: ReturnType<typeof fakeFetch>, extra: Partial<ConstructorParameters<typeof HttpClient>[0]> = {}) {
  return new HttpClient({ provider: 't', userAgent: 'ua', requestsPerSecond: 1000, concurrency: 4, timeoutMs: 200, maxRetries: 2, backoffBaseMs: 1, logger: silentLogger(), fetch, ...extra });
}

describe('HttpClient', () => {
  it('retries 429 honouring Retry-After, then succeeds', async () => {
    let n = 0;
    const f = fakeFetch([['/x', () => (++n < 2 ? json({}, 429, { 'retry-after': '0' }) : json({ ok: 1 }))]]);
    expect(await client(f).getJson('https://api.test/x')).toEqual({ ok: 1 });
    expect(f.calls).toHaveLength(2);
  });

  it('retries 5xx with backoff and gives up after maxRetries', async () => {
    const f = fakeFetch([['/x', () => json({}, 503)]]);
    await expect(client(f).getJson('https://api.test/x')).rejects.toMatchObject({ code: 'UPSTREAM_ERROR' });
    expect(f.calls).toHaveLength(3);
  });

  it('does not retry authentication failures and classifies them', async () => {
    const f = fakeFetch([['/x', () => json({}, 401)]]);
    const err = await client(f).getJson('https://api.test/x').catch((e) => e);
    expect(err).toBeInstanceOf(LookThemUpError);
    expect(err.code).toBe('AUTH_FAILED');
    expect(err.hint).toMatch(/credentials/);
    expect(f.calls).toHaveLength(1);
  });

  it('classifies network failures and timeouts', async () => {
    const down = fakeFetch([['/x', () => Promise.reject(new TypeError('fetch failed'))]]);
    await expect(client(down, { maxRetries: 0 }).getJson('https://api.test/x')).rejects.toMatchObject({ code: 'NETWORK_ERROR' });
    const slow = (async (_u: string | URL, init?: RequestInit) =>
      new Promise<Response>((_, rej) => init?.signal?.addEventListener('abort', () => rej(Object.assign(new Error('t'), { name: 'TimeoutError' }))))) as never;
    await expect(client(slow, { maxRetries: 0, timeoutMs: 20 }).getJson('https://api.test/x')).rejects.toMatchObject({ code: 'TIMEOUT' });
  });

  it('caches GET responses when storage is given', async () => {
    const f = fakeFetch([['/x', () => json({ v: 1 })]]);
    const c = client(f, { storage: Storage.inMemory(), cacheTtlMs: 60_000 });
    await c.getJson('https://api.test/x');
    await c.getJson('https://api.test/x');
    expect(f.calls).toHaveLength(1);
  });

  it('parses Retry-After seconds and dates', () => {
    expect(parseRetryAfter('3')).toBe(3000);
    expect(parseRetryAfter(null)).toBeUndefined();
    expect(parseRetryAfter(new Date(Date.now() + 5000).toUTCString())).toBeGreaterThan(3000);
  });
});

describe('RateLimiter', () => {
  it('limits concurrency', async () => {
    const rl = new RateLimiter(1000, 2);
    let active = 0;
    let peak = 0;
    await Promise.all(
      Array.from({ length: 6 }, () =>
        rl.run(async () => {
          active++;
          peak = Math.max(peak, active);
          await new Promise((r) => setTimeout(r, 5));
          active--;
        }),
      ),
    );
    expect(peak).toBe(2);
  });

  it('spaces requests to the configured rate', async () => {
    const rl = new RateLimiter(50, 5);
    const t = Date.now();
    await Promise.all(Array.from({ length: 5 }, () => rl.run(async () => undefined)));
    expect(Date.now() - t).toBeGreaterThanOrEqual(70);
  });
});
