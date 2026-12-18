import { existsSync, readdirSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse as parseYaml, stringify } from 'yaml';
import { z } from 'zod';
import { LookThemUpError } from '../core/errors.js';
import { ResearchProfile } from './schema.js';

export const BUILTIN_PROFILES_DIR = fileURLToPath(new URL('../../profiles', import.meta.url));

export interface ProfileEntry {
  name: string;
  path: string;
  description?: string;
  valid: boolean;
  error?: string;
}

/** Profiles come from the built-in folder, then user folders (later folders override earlier ones). */
export class ProfileStore {
  readonly dirs: string[];

  constructor(extraDirs: string[], private readonly userDir: string) {
    this.dirs = [BUILTIN_PROFILES_DIR, ...extraDirs.map((d) => resolve(d)), userDir];
  }

  list(): ProfileEntry[] {
    const byName = new Map<string, ProfileEntry>();
    for (const dir of this.dirs) {
      if (!existsSync(dir)) continue;
      for (const f of readdirSync(dir).filter((f) => /\.ya?ml$/.test(f))) {
        const path = join(dir, f);
        const r = parseProfileText(readFileSync(path, 'utf8'));
        const name = r.profile?.name ?? basename(f).replace(/\.ya?ml$/, '');
        byName.set(name, { name, path, description: r.profile?.description, valid: !!r.profile, error: r.error });
      }
    }
    return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
  }

  get(name: string): ResearchProfile {
    const entry = this.list().find((e) => e.name === name);
    if (!entry) throw new LookThemUpError('NOT_FOUND', `Research Profile "${name}" not found`, { hint: `Available: ${this.list().map((e) => e.name).join(', ') || 'none'}.` });
    const r = parseProfileText(readFileSync(entry.path, 'utf8'));
    if (!r.profile) throw new LookThemUpError('INVALID_INPUT', `Research Profile "${name}" is invalid: ${r.error}`);
    return r.profile;
  }

  /** Saves a profile into the user profiles folder. */
  save(input: unknown): { profile: ResearchProfile; path: string } {
    const parsed = ResearchProfile.safeParse(input);
    if (!parsed.success) throw new LookThemUpError('INVALID_INPUT', z.prettifyError(parsed.error));
    mkdirSync(this.userDir, { recursive: true });
    const path = join(this.userDir, `${parsed.data.name}.yaml`);
    writeFileSync(path, stringify(parsed.data), 'utf8');
    return { profile: parsed.data, path };
  }
}

export function parseProfileText(text: string): { profile?: ResearchProfile; error?: string } {
  let raw: unknown;
  try {
    raw = parseYaml(text);
  } catch (e) {
    return { error: `YAML error: ${(e as Error).message}` };
  }
  const r = ResearchProfile.safeParse(raw);
  return r.success ? { profile: r.data } : { error: z.prettifyError(r.error) };
}

/** The profile in a YAML text; an invalid one is an INVALID_INPUT error. */
export function requireProfile(text: string): ResearchProfile {
  const parsed = parseProfileText(text);
  if (!parsed.profile) throw new LookThemUpError('INVALID_INPUT', `Invalid profile:\n${parsed.error}`);
  return parsed.profile;
}
