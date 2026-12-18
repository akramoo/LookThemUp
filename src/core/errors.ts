import type { StructuredError } from './domain.js';

export type ErrorCode =
  | 'CONFIG_MISSING'
  | 'AUTH_FAILED'
  | 'ACCESS_DENIED'
  | 'ACCOUNT_RESTRICTED'
  | 'RATE_LIMITED'
  | 'QUOTA_EXCEEDED'
  | 'NOT_FOUND'
  | 'TIMEOUT'
  | 'NETWORK_ERROR'
  | 'UPSTREAM_ERROR'
  | 'BAD_RESPONSE'
  | 'UNSUPPORTED'
  | 'ROBOTS_DISALLOWED'
  | 'INVALID_INPUT'
  | 'PROVIDER_DISABLED'
  | 'INTERNAL';

const RETRYABLE: ReadonlySet<ErrorCode> = new Set(['RATE_LIMITED', 'TIMEOUT', 'NETWORK_ERROR', 'UPSTREAM_ERROR']);

export class LookThemUpError extends Error {
  readonly code: ErrorCode;
  readonly hint?: string;
  readonly provider?: string;
  readonly status?: number;
  readonly retryAfterMs?: number;

  constructor(
    code: ErrorCode,
    message: string,
    opts: { hint?: string; provider?: string; status?: number; retryAfterMs?: number; cause?: unknown } = {},
  ) {
    super(message, { cause: opts.cause });
    this.name = 'LookThemUpError';
    this.code = code;
    this.hint = opts.hint;
    this.provider = opts.provider;
    this.status = opts.status;
    this.retryAfterMs = opts.retryAfterMs;
  }

  get retryable(): boolean {
    return RETRYABLE.has(this.code);
  }

  toStructured(): StructuredError {
    return { code: this.code, message: this.message, hint: this.hint, provider: this.provider, retryable: this.retryable };
  }
}

export function toStructuredError(err: unknown, provider?: string): StructuredError {
  if (err instanceof LookThemUpError) return { ...err.toStructured(), provider: err.provider ?? provider };
  const message = err instanceof Error ? err.message : String(err);
  return { code: 'INTERNAL', message, provider, retryable: false };
}
