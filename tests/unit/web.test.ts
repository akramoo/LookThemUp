import { describe, expect, it } from 'vitest';
import { extractListing, WebFetcher } from '../../src/extraction/web.js';
import { silentLogger } from '../../src/logging/index.js';
import { scrubReligion } from '../../src/verification/evidence.js';
import { fakeFetch, html } from '../helpers.js';

const fetcher = (routes: Parameters<typeof fakeFetch>[0]) => new WebFetcher({ userAgent: 'ua', logger: silentLogger(), fetch: fakeFetch(routes), requestsPerSecondPerHost: 1000 });

describe('WebFetcher', () => {
  it('extracts text, title and publication date', async () => {
    const page = await fetcher([
      ['/robots.txt', () => new Response('', { status: 404 })],
      ['/a', () => html('<html><head><title>T</title><meta property="article:published_time" content="2024-01-02"></head><body><script>x()</script><p>Hello  world</p></body></html>')],
    ]).fetchPage('https://site.test/a');
    expect(page).toMatchObject({ title: 'T', publishedAt: '2024-01-02', text: 'Hello world' });
  });

  it('refuses robots-disallowed paths, LinkedIn, private networks and access-controlled pages', async () => {
    const f = fetcher([
      ['/robots.txt', () => new Response('User-agent: *\nDisallow: /no/', { status: 200 })],
      ['/login', () => new Response('', { status: 403 })],
    ]);
    await expect(f.fetchPage('https://site.test/no/x')).rejects.toMatchObject({ code: 'ROBOTS_DISALLOWED' });
    await expect(f.fetchPage('https://www.linkedin.com/in/someone')).rejects.toMatchObject({ code: 'ROBOTS_DISALLOWED' });
    await expect(f.fetchPage('http://127.0.0.1/x')).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    await expect(f.fetchPage('https://site.test/login')).rejects.toMatchObject({ code: 'ACCESS_DENIED' });
  });

  it('refuses 401 and 403 pages without bypassing them, and classifies other failures like the HTTP client', async () => {
    const f = fetcher([
      ['/robots.txt', () => new Response('', { status: 404 })],
      ['/private', () => new Response('', { status: 401 })],
      ['/gone', () => new Response('', { status: 404 })],
      ['/busy', () => new Response('', { status: 429, headers: { 'retry-after': '7' } })],
      ['/down', () => new Response('', { status: 503 })],
    ]);
    await expect(f.fetchPage('https://site.test/private')).rejects.toMatchObject({ code: 'ACCESS_DENIED', message: expect.stringContaining('not bypassing it') });
    await expect(f.fetchPage('https://site.test/gone')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(f.fetchPage('https://site.test/busy')).rejects.toMatchObject({ code: 'RATE_LIMITED', retryAfterMs: 7000 });
    await expect(f.fetchPage('https://site.test/down')).rejects.toMatchObject({ code: 'UPSTREAM_ERROR' });
  });

  it('treats an unreachable robots.txt conservatively (disallow)', async () => {
    const f = fetcher([['/robots.txt', () => new Response('', { status: 503 })]]);
    await expect(f.fetchPage('https://down.test/x')).rejects.toMatchObject({ code: 'ROBOTS_DISALLOWED' });
  });

  it('extracts listing entries with selectors', () => {
    const out = extractListing('<div class="p"><b>Amel Exemple</b><i>CEO</i><a href="/amel">x</a></div>', 'https://site.test/list', { item: '.p', name: 'b', role: 'i', link: 'a' });
    expect(out[0]).toMatchObject({ name: 'Amel Exemple', role: 'CEO', link: 'https://site.test/amel' });
  });

  it('scrubs religious terms from stored snippets', () => {
    expect(scrubReligion('Il est musulman et chrétien')).not.toMatch(/musulman|chrétien/);
  });
});
