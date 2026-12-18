/** Builds the enabled Provider adapters from configuration. Adding a provider = one entry here. */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parse as parseYaml } from 'yaml';
import { providerSettings, type AppConfig } from '../config/index.js';
import { HttpClient, type FetchLike } from '../extraction/http.js';
import type { Logger } from '../logging/index.js';
import type { Storage } from '../storage/db.js';
import { INPI_DESCRIPTOR, InpiProvider } from './inpi/index.js';
import { RECHERCHE_ENTREPRISES_DESCRIPTOR, RechercheEntreprisesProvider } from './recherche-entreprises/index.js';
import type { Provider, ProviderDescriptor } from './types.js';
import { WIKIDATA_DESCRIPTOR, WikidataProvider } from './wikidata/index.js';

export interface ProviderFactoryDeps {
  config: AppConfig;
  logger: Logger;
  storage?: Storage;
  fetch?: FetchLike;
}

/** The rate limit a Provider runs at: its descriptor's, unless the config overrides it. `list_providers` reports the same. */
export function effectiveRateLimit(config: AppConfig, d: Pick<ProviderDescriptor, 'id' | 'rateLimit'>): ProviderDescriptor['rateLimit'] {
  const s = providerSettings(config, d.id);
  return { ...d.rateLimit, requestsPerSecond: s.requestsPerSecond ?? d.rateLimit.requestsPerSecond, concurrency: s.concurrency ?? d.rateLimit.concurrency };
}

function http(deps: ProviderFactoryDeps, d: Pick<ProviderDescriptor, 'id' | 'rateLimit'>): HttpClient {
  const s = providerSettings(deps.config, d.id);
  const limit = effectiveRateLimit(deps.config, d);
  return new HttpClient({
    provider: d.id,
    userAgent: deps.config.userAgent,
    requestsPerSecond: limit.requestsPerSecond,
    concurrency: limit.concurrency,
    timeoutMs: s.timeoutMs ?? 30_000,
    maxRetries: s.maxRetries ?? 3,
    logger: deps.logger.child({ provider: d.id }),
    fetch: deps.fetch,
    storage: deps.config.cache.enabled ? deps.storage : undefined,
    cacheTtlMs: deps.config.cache.ttlHours * 3_600_000,
  });
}

function inpiRoleCodes(): Record<string, string> {
  try {
    const doc = parseYaml(readFileSync(fileURLToPath(new URL('../../data/inpi-role-codes.yaml', import.meta.url)), 'utf8')) as { codes?: Record<string, string> };
    return doc.codes ?? {};
  } catch {
    return {};
  }
}

export function createProviders(deps: ProviderFactoryDeps): Provider[] {
  const re = new RechercheEntreprisesProvider(
    http(deps, RECHERCHE_ENTREPRISES_DESCRIPTOR),
    providerSettings(deps.config, 'recherche-entreprises').maxPages ?? 4,
  );
  const inpi = new InpiProvider(http(deps, INPI_DESCRIPTOR), deps.config.credentials.inpi, inpiRoleCodes());
  const wd = new WikidataProvider(http(deps, WIKIDATA_DESCRIPTOR));
  return [re, inpi, wd];
}
