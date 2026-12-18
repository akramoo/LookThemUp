/**
 * Provider fan-out: runs one Provider operation (people search, company search, company profile,
 * person appointments, cross-reference) across the eligible Providers and says what happened.
 *
 * It owns selection (enabled, configured, coverage, capability, explicit provider list), skip
 * reports, the parallel run, timing, failure isolation (one failing Provider never sinks the
 * operation) and ProviderReport building. Callers supply only what differs: the capability, the
 * query's filters and the call itself.
 */
import type { ProviderReport } from '../core/domain.js';
import { toStructuredError } from '../core/errors.js';
import type { AppConfig } from '../config/index.js';
import type { Logger } from '../logging/index.js';
import type { Provider, ProviderDescriptor, ProviderOperation } from '../providers/types.js';
import { supports, unsupportedFilters } from '../providers/types.js';

export interface FanOutDeps {
  providers: Provider[];
  settings: AppConfig['providers'];
  logger: Logger;
}

/** What one Provider returned for an operation. */
interface Outcome<T> {
  items: T[];
  notes?: string[];
  hasMore?: boolean;
}

export interface Operation<T> {
  /** The Provider method the operation calls; a Provider without it cannot run the operation. */
  capability: ProviderOperation;
  /** Names the operation in the notes of skipped Providers, e.g. "Cross-reference skipped: ...". */
  label?: string;
  /** Countries the operation concerns; a Provider covering none of them is skipped. Empty: any. */
  countries: string[];
  /** Explicit Provider list from the caller. Empty or absent: every eligible Provider. */
  only?: string[];
  /**
   * Opportunistic operation (cross-referencing): Providers that do not concern it are passed over
   * without a word, and one that is disabled, uncovered or unconfigured is reported only when the
   * caller named it, so Providers nobody asked for do not clutter the reports.
   */
  optional?: boolean;
  /** Filters the query asked for. A Provider cannot apply some of them: it is reported as partial, or skipped when they narrow who is returned. */
  filters?: { requested: string[]; supported: (d: ProviderDescriptor) => string[]; narrowing?: string[] };
  /** Whether this Provider has anything to do in the operation. Only used with `optional`. */
  relevant?: (p: Provider) => boolean;
  /**
   * Whether an item answers the operation. Providers only translate, so what they return is judged
   * here, once, for every Provider: items that do not answer never reach a report count or the caller.
   */
  accept?: (item: T) => boolean;
  run: (p: Provider) => Promise<Outcome<T>>;
}

/** What selection reads of an operation: everything but the item-typed parts. */
type Scope = Omit<Operation<unknown>, 'run' | 'accept'>;

export interface FanOutResult<T> {
  items: T[];
  reports: ProviderReport[];
  /** Providers that passed selection (whether or not they then ran). Zero means nothing could run the operation. */
  eligible: number;
}

export class ProviderFanOut {
  constructor(private readonly deps: FanOutDeps) {}

  async run<T>(op: Operation<T>): Promise<FanOutResult<T>> {
    const { chosen, reports } = this.select(op);
    const runs = await Promise.all(chosen.map((p) => this.runOne(op, p)));
    const items: T[] = [];
    for (const r of runs) {
      items.push(...r.items);
      if (r.report) reports.push(r.report);
    }
    return { items, reports, eligible: chosen.length };
  }

  private select(op: Scope): { chosen: Provider[]; reports: ProviderReport[] } {
    const only = op.only?.length ? op.only : undefined;
    // An optional operation never repeats what the discovery step already said about unknown ids.
    const reports = op.optional ? [] : this.unknownProviders(only ?? []).map((id) => skipped(id, `Unknown provider "${id}". Run list_providers.`));
    const chosen: Provider[] = [];
    for (const p of this.deps.providers.filter((x) => concerns(op, x, only))) {
      const reason = this.eligibility(op, p);
      if (!reason) chosen.push(p);
      else if (isReported(op, reason, only?.includes(p.descriptor.id) ?? false)) reports.push(skipped(p.descriptor.id, reason.message, reason.code, op.label));
    }
    return { chosen, reports };
  }

  private unknownProviders(ids: string[]): string[] {
    const known = new Set(this.deps.providers.map((p) => p.descriptor.id));
    return ids.filter((id) => !known.has(id));
  }

  /** Why a Provider cannot run the operation. `onlyIfNamed` reasons are reported only when the caller asked for that Provider. */
  private eligibility(op: Scope, p: Provider): { message: string; code: string; onlyIfNamed: boolean } | undefined {
    const d = p.descriptor;
    if (this.deps.settings[d.id]?.enabled === false) return { message: 'Disabled in config.', code: 'PROVIDER_DISABLED', onlyIfNamed: true };
    if (!supports(p, op.capability)) return { message: `Does not support ${op.capability}.`, code: 'UNSUPPORTED', onlyIfNamed: true };
    if (op.countries.length && !d.countries.includes('*') && !op.countries.some((c) => d.countries.includes(c))) {
      return { message: `No coverage for ${op.countries.join(', ')} (covers ${d.countries.join(', ')}).`, code: 'UNSUPPORTED', onlyIfNamed: false };
    }
    if (!p.isConfigured()) return { message: `Not configured: set ${d.auth.envVars.join(' and ')}. ${d.auth.notes}`, code: 'CONFIG_MISSING', onlyIfNamed: false };
    return undefined;
  }

  private async runOne<T>(op: Operation<T>, p: Provider): Promise<{ items: T[]; report?: ProviderReport }> {
    const id = p.descriptor.id;
    const started = Date.now();
    const unsupported = op.filters ? unsupportedFilters(op.filters.requested, op.filters.supported(p.descriptor)) : [];
    const narrowingMissing = unsupported.filter((f) => op.filters?.narrowing?.includes(f));
    if (narrowingMissing.length) {
      const message = `Cannot apply ${narrowingMissing.join(', ')}; skipped for discovery so its results are not mistaken for filtered ones.`;
      return { items: [], report: { ...skipped(id, message, 'UNSUPPORTED', op.label), unsupportedFilters: unsupported } };
    }
    try {
      const out = await op.run(p);
      const items = op.accept ? out.items.filter(op.accept) : out.items;
      const notes = [...(out.notes ?? []), ...(unsupported.length ? [`Ignored filters: ${unsupported.join(', ')}.`] : []), ...(out.hasMore ? ['More results available (next page).'] : [])];
      const report: ProviderReport = { provider: id, status: unsupported.length ? 'partial' : 'ok', resultCount: items.length, unsupportedFilters: unsupported, notes, durationMs: Date.now() - started };
      return { items, report };
    } catch (err) {
      this.deps.logger.warn({ provider: id, err: (err as Error).message }, 'provider failed');
      return { items: [], report: { provider: id, status: 'failed', resultCount: 0, unsupportedFilters: unsupported, notes: [], error: toStructuredError(err, id), durationMs: Date.now() - started } };
    }
  }
}

/**
 * Merges ProviderReports of repeated runs (one per seed-first candidate, or a cross-reference
 * after discovery) into one report per Provider: counts and durations are summed, and a failure
 * is kept. A Provider that failed in some runs and worked in others is `partial`. A skipped run
 * never changes the status of the other: the earlier report stands, and the later one only adds
 * its notes.
 */
export function mergeReports(a: ProviderReport[], b: ProviderReport[]): ProviderReport[] {
  const merged = new Map<string, ProviderReport>();
  for (const r of [...a, ...b]) {
    const prev = merged.get(r.provider);
    merged.set(r.provider, prev ? mergeTwo(prev, r) : { ...r, notes: [...new Set(r.notes)] });
  }
  return [...merged.values()];
}

function mergeTwo(a: ProviderReport, b: ProviderReport): ProviderReport {
  const notes = [...new Set([...a.notes, ...b.notes])];
  const durationMs = a.durationMs + b.durationMs;
  const laterFailed = b.status === 'failed';
  if (b.status === 'skipped' || (a.status === 'skipped' && !laterFailed)) return { ...a, notes, durationMs };
  return {
    provider: a.provider,
    status: a.status === b.status ? a.status : 'partial',
    resultCount: a.resultCount + b.resultCount,
    unsupportedFilters: [...new Set([...a.unsupportedFilters, ...b.unsupportedFilters])],
    notes,
    error: [a, b].find((r) => r.status === 'failed')?.error,
    durationMs,
  };
}

/** Whether the operation concerns this Provider at all: it is on the caller's list, and for an optional operation it has something to do. */
function concerns(op: Scope, p: Provider, only: string[] | undefined): boolean {
  if (only && !only.includes(p.descriptor.id)) return false;
  return !op.optional || (supports(p, op.capability) && (op.relevant?.(p) ?? true));
}

/** Explicitly named Providers are always reported; others unless the operation is optional or the reason is only worth saying when asked. */
function isReported(op: Scope, reason: { onlyIfNamed: boolean }, named: boolean): boolean {
  return named || (!op.optional && !reason.onlyIfNamed);
}

function skipped(provider: string, message: string, code = 'UNSUPPORTED', label?: string): ProviderReport {
  return { provider, status: 'skipped', resultCount: 0, unsupportedFilters: [], notes: [label ? `${label} skipped: ${message}` : message], error: { code, message }, durationMs: 0 };
}
