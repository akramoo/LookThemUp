/**
 * Configuration: environment variables (and an optional .env in the working directory),
 * plus an optional YAML file for everything that is not a secret.
 */
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { parse as parseYaml } from 'yaml';
import { z } from 'zod';
import { LookThemUpError } from '../core/errors.js';

const ProviderSettings = z.object({
  enabled: z.boolean().default(true),
  requestsPerSecond: z.number().positive().optional(),
  concurrency: z.number().int().positive().optional(),
  timeoutMs: z.number().int().positive().optional(),
  maxRetries: z.number().int().min(0).max(10).optional(),
  /** Upper bound on pages fetched per query, to keep fan-out searches cheap. */
  maxPages: z.number().int().positive().optional(),
});
export type ProviderSettings = z.infer<typeof ProviderSettings>;

export const FileConfig = z
  .object({
    dataDir: z.string().optional(),
    logLevel: z.enum(['trace', 'debug', 'info', 'warn', 'error', 'fatal', 'silent']).optional(),
    userAgent: z.string().optional(),
    providers: z.record(z.string(), ProviderSettings).default({}),
    defaults: z
      .object({
        limit: z.number().int().positive().max(500).default(25),
        countries: z.array(z.string()).default(['FR']),
        currentOnly: z.boolean().default(true),
        profile: z.string().optional(),
      })
      .default({ limit: 25, countries: ['FR'], currentOnly: true }),
    cache: z.object({ enabled: z.boolean().default(true), ttlHours: z.number().positive().default(24) }).default({ enabled: true, ttlHours: 24 }),
    retention: z.object({ resultSetDays: z.number().positive().default(30) }).default({ resultSetDays: 30 }),
    verification: z.object({ freshnessDays: z.number().positive().default(90) }).default({ freshnessDays: 90 }),
    /** Named groups of ISO country codes, usable wherever a country is accepted: e.g. maghreb: [DZ, MA, TN]. */
    geoGroups: z.record(z.string(), z.array(z.string())).default({}),
    profilesDirs: z.array(z.string()).default([]),
    web: z
      .object({ requestsPerSecondPerHost: z.number().positive().default(1), maxBytes: z.number().int().positive().default(2_000_000) })
      .default({ requestsPerSecondPerHost: 1, maxBytes: 2_000_000 }),
  })
  .strict();
export type FileConfig = z.infer<typeof FileConfig>;

export interface AppConfig extends FileConfig {
  dataDir: string;
  logLevel: NonNullable<FileConfig['logLevel']>;
  userAgent: string;
  credentials: {
    inpi?: { username: string; password: string };
    pappersApiKey?: string;
  };
  configFile?: string;
}

const DEFAULT_UA = 'LookThemUp/0.1 (+https://github.com/akramoo/LookThemUp)';

export function loadDotEnv(cwd = process.cwd()): void {
  const p = join(cwd, '.env');
  if (existsSync(p)) {
    try {
      process.loadEnvFile(p);
    } catch {
      /* malformed .env is reported by validation of the values that matter */
    }
  }
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env, cwd = process.cwd()): AppConfig {
  const configFile = env.LOOKTHEMUP_CONFIG
    ? resolve(cwd, env.LOOKTHEMUP_CONFIG)
    : [join(cwd, 'lookthemup.config.yaml'), join(cwd, 'lookthemup.config.yml')].find((p) => existsSync(p));

  let raw: unknown = {};
  if (configFile) {
    if (!existsSync(configFile)) {
      throw new LookThemUpError('CONFIG_MISSING', `Config file not found: ${configFile}`, { hint: 'Check LOOKTHEMUP_CONFIG.' });
    }
    raw = parseYaml(readFileSync(configFile, 'utf8')) ?? {};
  }
  const parsed = FileConfig.safeParse(raw);
  if (!parsed.success) {
    throw new LookThemUpError('INVALID_INPUT', `Invalid config ${configFile}: ${z.prettifyError(parsed.error)}`);
  }
  const file = parsed.data;

  const inpiUser = env.INPI_USERNAME?.trim();
  const inpiPass = env.INPI_PASSWORD?.trim();
  return {
    ...file,
    dataDir: resolve(cwd, expandHome(env.LOOKTHEMUP_DATA_DIR?.trim() || file.dataDir || join(homedir(), '.lookthemup'))),
    logLevel: (env.LOOKTHEMUP_LOG_LEVEL?.trim() as AppConfig['logLevel']) || file.logLevel || 'info',
    userAgent: env.LOOKTHEMUP_USER_AGENT?.trim() || file.userAgent || DEFAULT_UA,
    credentials: {
      inpi: inpiUser && inpiPass ? { username: inpiUser, password: inpiPass } : undefined,
      pappersApiKey: env.PAPPERS_API_KEY?.trim() || undefined,
    },
    profilesDirs: file.profilesDirs.map((d) => resolve(cwd, expandHome(d))),
    configFile,
  };
}

function expandHome(p: string): string {
  return p === '~' || p.startsWith('~/') || p.startsWith('~\\') ? join(homedir(), p.slice(1)) : p;
}

export function providerSettings(config: AppConfig, id: string): ProviderSettings {
  return config.providers[id] ?? { enabled: true };
}
