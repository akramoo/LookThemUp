/**
 * HTTP extraction engine shared by every provider: timeouts, retries with exponential backoff
 * (honouring Retry-After), per-provider rate limiting (see rate-limiter.ts), response caching,
 * error classification and request tracing.
 */
import { createHash } from 'node:crypto';
import { LookThemUpError, type ErrorCode } from '../core/errors.js';
import type { Logger } from '../logging/index.js';
import type { Storage } from '../storage/db.js';
import { RateLimiter, sleep } from './rate-limiter.js';

export type FetchLike = (input: string | URL, init?: RequestInit) => Promise<Response>;

export interface HttpClientOptions {
  provider: string;
  userAgent: string;
  requestsPerSecond: number;
  concurrency: number;
  timeoutMs: number;
  maxRetries: number;
  logger: Logger;
  fetch?: FetchLike;
  storage?: Storage;
  cacheTtlMs?: number;
  /** Max wait honoured from a Retry-After header before giving up. */
  maxRetryAfterMs?: number;
  /** Base backoff; tests set it low. */
  backoffBaseMs?: number;
}

export interface RequestOptions {
  method?: 'GET' | 'POST';
  headers?: Record<string, string>;
  body?: unknown;
  /** Cache GET responses, keyed by URL alone, so credentials must travel in headers, never in the URL. Default true for GET. */
  cache?: boolean;
  /** Map provider-specific statuses to clearer errors. */
  classify?: (status: number, body: string) => LookThemUpError | undefined;
}

export class HttpClient {
  private limiter: RateLimiter;
  private fetchImpl: FetchLike;
  private seq = 0;

  constructor(private readonly opts: HttpClientOptions) {
    this.limiter = new RateLimiter(opts.requestsPerSecond, opts.concurrency);
    this.fetchImpl = opts.fetch ?? ((i, init) => fetch(i, init));
  }

  async getJson<T = unknown>(url: string, ro: RequestOptions = {}): Promise<T> {
    return JSON.parse(await this.request(url, ro)) as T;
  }

  async postJson<T = unknown>(url: string, body: unknown, ro: RequestOptions = {}): Promise<T> {
    return JSON.parse(await this.request(url, { ...ro, method: 'POST', body, cache: false })) as T;
  }

  /** Returns the response body text. Throws LookThemUpError. */
  async request(url: string, ro: RequestOptions = {}): Promise<string> {
    const method = ro.method ?? 'GET';
    const useCache = method === 'GET' && ro.cache !== false && !!this.opts.storage && (this.opts.cacheTtlMs ?? 0) > 0;
    const cacheKey = useCache ? `${this.opts.provider}:${createHash('sha256').update(url).digest('hex')}` : '';
    if (useCache) {
      const hit = this.opts.storage!.cacheGet(cacheKey);
      if (hit !== undefined) {
        this.opts.logger.debug({ provider: this.opts.provider, url: redactUrl(url) }, 'cache hit');
        return hit;
      }
    }

    const traceId = `${this.opts.provider}-${++this.seq}`;
    let attempt = 0;
    for (;;) {
      attempt++;
      try {
        const body = await this.limiter.run(() => this.once(url, method, ro, traceId));
        if (useCache) this.opts.storage!.cacheSet(cacheKey, this.opts.provider, body, this.opts.cacheTtlMs!);
        return body;
      } catch (err) {
        const e = err instanceof LookThemUpError ? err : new LookThemUpError('NETWORK_ERROR', String(err), { provider: this.opts.provider, cause: err });
        if (!e.retryable || attempt > this.opts.maxRetries) throw e;
        const backoff = (this.opts.backoffBaseMs ?? 500) * 2 ** (attempt - 1) * (0.8 + Math.random() * 0.4);
        const wait = e.retryAfterMs !== undefined ? Math.min(e.retryAfterMs, this.opts.maxRetryAfterMs ?? 30_000) : backoff;
        this.opts.logger.warn({ traceId, code: e.code, attempt, waitMs: Math.round(wait) }, 'retrying request');
        await sleep(wait);
      }
    }
  }

  private async once(url: string, method: string, ro: RequestOptions, traceId: string): Promise<string> {
    const started = Date.now();
    const headers: Record<string, string> = { 'User-Agent': this.opts.userAgent, Accept: 'application/json', ...ro.headers };
    if (ro.body !== undefined) headers['Content-Type'] = 'application/json';
    let res: Response;
    try {
      res = await this.fetchImpl(url, {
        method,
        headers,
        body: ro.body !== undefined ? JSON.stringify(ro.body) : undefined,
        signal: AbortSignal.timeout(this.opts.timeoutMs),
      });
    } catch (err) {
      const name = (err as { name?: string })?.name;
      if (name === 'TimeoutError' || name === 'AbortError') {
        throw new LookThemUpError('TIMEOUT', `Request timed out after ${this.opts.timeoutMs} ms`, { provider: this.opts.provider, cause: err });
      }
      throw new LookThemUpError('NETWORK_ERROR', `Could not reach ${new URL(url).host}: ${(err as Error)?.message ?? err}`, {
        provider: this.opts.provider,
        hint: 'Check your internet connection or whether the service is down.',
        cause: err,
      });
    }
    const text = await res.text();
    this.opts.logger.debug({ traceId, provider: this.opts.provider, method, url: redactUrl(url), status: res.status, ms: Date.now() - started }, 'http');
    if (res.ok) return text;

    const custom = ro.classify?.(res.status, text);
    if (custom) throw custom;
    throw classifyStatus(this.opts.provider, res.status, text, res.headers.get('retry-after'));
  }
}

/** What a failing HTTP status means, for the HTTP client and the web fetcher alike. */
export function errorCodeForStatus(status: number): ErrorCode {
  if (status === 400) return 'INVALID_INPUT';
  if (status === 401) return 'AUTH_FAILED';
  if (status === 403) return 'ACCESS_DENIED';
  if (status === 404) return 'NOT_FOUND';
  if (status === 429) return 'RATE_LIMITED';
  return status >= 500 ? 'UPSTREAM_ERROR' : 'BAD_RESPONSE';
}

const STATUS_HINTS: Partial<Record<number, string>> = {
  401: 'Check the credentials configured for this provider.',
  403: 'Your account may not have access to this API yet, or the credentials are wrong.',
  429: 'Wait and retry, or lower requestsPerSecond for this provider.',
};

export function classifyStatus(provider: string, status: number, body: string, retryAfter: string | null): LookThemUpError {
  const code = errorCodeForStatus(status);
  const summary: Partial<Record<ErrorCode, string>> = {
    INVALID_INPUT: `Provider rejected the request: ${body.slice(0, 300)}`,
    AUTH_FAILED: 'Authentication failed',
    ACCESS_DENIED: 'Access denied',
    NOT_FOUND: 'Not found',
    RATE_LIMITED: 'Rate limit or quota exceeded',
    UPSTREAM_ERROR: `Provider error ${status}`,
  };
  return new LookThemUpError(code, `${summary[code] ?? `Unexpected status ${status}`} (HTTP ${status})`, {
    provider,
    status,
    hint: STATUS_HINTS[status],
    retryAfterMs: parseRetryAfter(retryAfter),
  });
}

export function parseRetryAfter(v: string | null): number | undefined {
  if (!v) return undefined;
  const secs = Number(v);
  if (Number.isFinite(secs)) return Math.max(0, secs * 1000);
  const date = Date.parse(v);
  return Number.isFinite(date) ? Math.max(0, date - Date.now()) : undefined;
}

function redactUrl(url: string): string {
  return url.replace(/(api_token|token|key|password)=[^&]+/gi, '$1=***');
}
