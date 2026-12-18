/** Wires the application (dependency injection root). Tests pass their own providers/fetch/storage. */
import { join } from 'node:path';
import { loadConfig, loadDotEnv, type AppConfig } from '../config/index.js';
import type { FetchLike } from '../extraction/http.js';
import { WebFetcher } from '../extraction/web.js';
import { createLogger, type Logger } from '../logging/index.js';
import { ProfileStore } from '../profiles/loader.js';
import { createProviders } from '../providers/registry.js';
import type { Provider } from '../providers/types.js';
import { Orchestrator } from '../search/orchestrator.js';
import { Storage } from '../storage/db.js';
import { SuppressionList } from '../suppression/index.js';
import { LookThemUp } from './lookthemup.js';

export interface CreateOptions {
  config?: AppConfig;
  storage?: Storage;
  providers?: Provider[];
  fetch?: FetchLike;
  logger?: Logger;
}

export function createApp(o: CreateOptions = {}): LookThemUp {
  if (!o.config) loadDotEnv();
  const config = o.config ?? loadConfig();
  const logger = o.logger ?? createLogger(config.logLevel);
  const storage = o.storage ?? Storage.open(config.dataDir);
  const purged = storage.purgeExpired();
  if (purged.resultSets || purged.cache) logger.debug(purged, 'retention purge');
  const providers = o.providers ?? createProviders({ config, logger, storage, fetch: o.fetch });
  const suppression = new SuppressionList(storage);
  const orchestrator = new Orchestrator({ config, providers, storage, suppression, logger });
  const profiles = new ProfileStore(config.profilesDirs, join(config.dataDir, 'profiles'));
  const web = new WebFetcher({ userAgent: config.userAgent, logger, fetch: o.fetch, requestsPerSecondPerHost: config.web.requestsPerSecondPerHost, maxBytes: config.web.maxBytes });
  return new LookThemUp({ config, storage, providers, orchestrator, suppression, profiles, web, logger });
}
