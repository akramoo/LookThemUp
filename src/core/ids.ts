import { createHash, randomUUID } from 'node:crypto';

/** Deterministic short id from parts, so the same source record gets the same id across runs. */
export function stableId(prefix: string, ...parts: Array<string | undefined>): string {
  const h = createHash('sha256').update(parts.map((p) => p ?? '').join('␟')).digest('hex').slice(0, 16);
  return `${prefix}_${h}`;
}

export function randomId(prefix: string): string {
  return `${prefix}_${randomUUID().replace(/-/g, '').slice(0, 16)}`;
}

export function nowIso(): string {
  return new Date().toISOString();
}
