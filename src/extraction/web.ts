/**
 * Permitted public-web extraction: robots.txt is checked before every fetch, requests are
 * rate-limited per host, and only public http(s) HTML/text is read. No login, CAPTCHA,
 * paywall or anti-bot circumvention, no proxies, no headless browser.
 */
import * as cheerio from 'cheerio';
import robotsParser from 'robots-parser';
import { LookThemUpError } from '../core/errors.js';
import { nowIso } from '../core/ids.js';
import type { Logger } from '../logging/index.js';
import { errorCodeForStatus, parseRetryAfter, type FetchLike } from './http.js';
import { RateLimiter } from './rate-limiter.js';

export interface FetchedPage {
  url: string;
  finalUrl: string;
  title?: string;
  publishedAt?: string;
  text: string;
  html: string;
  retrievedAt: string;
}

export interface WebFetcherOptions {
  userAgent: string;
  logger: Logger;
  fetch?: FetchLike;
  requestsPerSecondPerHost?: number;
  maxBytes?: number;
  timeoutMs?: number;
}

type Robots = ReturnType<typeof robotsParser>;

export class WebFetcher {
  private robots = new Map<string, Promise<Robots | null>>();
  private limiters = new Map<string, RateLimiter>();
  private fetchImpl: FetchLike;

  constructor(private readonly opts: WebFetcherOptions) {
    this.fetchImpl = opts.fetch ?? ((i, init) => fetch(i, init));
  }

  async fetchPage(rawUrl: string): Promise<FetchedPage> {
    const url = requireFetchableUrl(rawUrl);
    const robots = await this.robotsFor(url);
    if (robots && robots.isAllowed(url.toString(), this.opts.userAgent) === false) {
      throw new LookThemUpError('ROBOTS_DISALLOWED', `robots.txt of ${url.host} disallows fetching ${url.pathname}`, {
        hint: 'Respecting robots.txt: use another source or cite the URL without fetching it.',
      });
    }
    const limiter = this.limiterFor(url.host);
    const res = await limiter.run(() => this.get(url.toString(), 'text/html,application/xhtml+xml,text/plain;q=0.9'));
    const type = res.headers.get('content-type') ?? '';
    if (!/html|text\/plain|xml/.test(type)) throw new LookThemUpError('BAD_RESPONSE', `Unsupported content type "${type}" at ${url}`);
    const html = await readCapped(res, this.opts.maxBytes ?? 2_000_000);
    const $ = cheerio.load(html);
    $('script, style, noscript, svg, iframe, nav, footer, form').remove();
    const text = $('body').text().replace(/\s+/g, ' ').trim() || $.root().text().replace(/\s+/g, ' ').trim();
    const publishedAt =
      $('meta[property="article:published_time"]').attr('content') ??
      $('meta[name="date"]').attr('content') ??
      $('time[datetime]').first().attr('datetime') ??
      undefined;
    return { url: rawUrl, finalUrl: res.url || rawUrl, title: $('title').first().text().trim() || undefined, publishedAt, text, html, retrievedAt: nowIso() };
  }

  private async get(url: string, accept: string): Promise<Response> {
    let res: Response;
    try {
      res = await this.fetchImpl(url, { headers: { 'User-Agent': this.opts.userAgent, Accept: accept }, redirect: 'follow', signal: AbortSignal.timeout(this.opts.timeoutMs ?? 20_000) });
    } catch (err) {
      throw new LookThemUpError('NETWORK_ERROR', `Could not fetch ${url}: ${(err as Error).message}`, { cause: err });
    }
    if (res.status === 401 || res.status === 403) {
      throw new LookThemUpError('ACCESS_DENIED', `${url} requires access we do not have (HTTP ${res.status}); not bypassing it.`);
    }
    if (!res.ok) {
      throw new LookThemUpError(errorCodeForStatus(res.status), `HTTP ${res.status} for ${url}`, { status: res.status, retryAfterMs: parseRetryAfter(res.headers.get('retry-after')) });
    }
    return res;
  }

  private robotsFor(url: URL): Promise<Robots | null> {
    const origin = url.origin;
    let p = this.robots.get(origin);
    if (!p) {
      p = (async () => {
        const robotsUrl = `${origin}/robots.txt`;
        try {
          const res = await this.fetchImpl(robotsUrl, { headers: { 'User-Agent': this.opts.userAgent }, signal: AbortSignal.timeout(10_000) });
          if (res.status >= 400 && res.status < 500) return null; // no robots.txt: allowed
          if (!res.ok) return robotsParser(robotsUrl, 'User-agent: *\nDisallow: /'); // server error: be conservative
          return robotsParser(robotsUrl, await res.text());
        } catch {
          return robotsParser(robotsUrl, 'User-agent: *\nDisallow: /');
        }
      })();
      this.robots.set(origin, p);
    }
    return p;
  }

  private limiterFor(host: string): RateLimiter {
    let l = this.limiters.get(host);
    if (!l) {
      l = new RateLimiter(this.opts.requestsPerSecondPerHost ?? 1, 1);
      this.limiters.set(host, l);
    }
    return l;
  }
}

/** The URL when it is public http(s) and not a site that forbids automated collection. Throws otherwise. */
function requireFetchableUrl(rawUrl: string): URL {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new LookThemUpError('INVALID_INPUT', `Not a valid URL: ${rawUrl}`);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new LookThemUpError('INVALID_INPUT', `Only http(s) URLs are fetched: ${rawUrl}`);
  if (/^(localhost|127\.|10\.|192\.168\.|169\.254\.|\[::1\])/.test(url.hostname)) {
    throw new LookThemUpError('INVALID_INPUT', `Refusing to fetch a private-network address: ${url.hostname}`);
  }
  if (/(^|\.)linkedin\.com$/.test(url.hostname)) {
    throw new LookThemUpError('ROBOTS_DISALLOWED', 'LinkedIn forbids automated collection of profiles; LookThemUp does not fetch it.', {
      hint: 'Cite the LinkedIn URL as a profile link instead, or use another public source.',
    });
  }
  return url;
}

async function readCapped(res: Response, max: number): Promise<string> {
  const buf = await res.arrayBuffer();
  return new TextDecoder().decode(buf.byteLength > max ? buf.slice(0, max) : buf);
}

/** Extracts structured entries from a listing page with CSS selectors (Seed Sources). */
export function extractListing(
  html: string,
  baseUrl: string,
  sel: { item: string; name: string; company?: string; role?: string; link?: string },
): Array<{ name: string; company?: string; role?: string; link?: string; snippet: string }> {
  const $ = cheerio.load(html);
  const out: Array<{ name: string; company?: string; role?: string; link?: string; snippet: string }> = [];
  $(sel.item).each((_, el) => {
    const node = $(el);
    const name = node.find(sel.name).first().text().replace(/\s+/g, ' ').trim();
    if (!name) return;
    const pick = (s?: string) => (s ? node.find(s).first().text().replace(/\s+/g, ' ').trim() || undefined : undefined);
    const href = sel.link ? node.find(sel.link).first().attr('href') : undefined;
    out.push({
      name,
      company: pick(sel.company),
      role: pick(sel.role),
      link: href ? new URL(href, baseUrl).toString() : undefined,
      snippet: node.text().replace(/\s+/g, ' ').trim().slice(0, 400),
    });
  });
  return out;
}
