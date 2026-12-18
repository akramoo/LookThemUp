import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parse as parseYaml } from 'yaml';
import { normalizeName } from './names.js';

export interface IndustryResolution {
  input: string;
  alias?: string;
  naf: string[];
  keywords: string[];
  /** true when the industry has no exact registry code and matching relies on keywords/broad codes. */
  inferred: boolean;
  /** Input not found in the alias table and not a NAF code. */
  unknown: boolean;
}

interface AliasDoc {
  aliases: Record<string, { names: string[]; naf: string[]; keywords?: string[] }>;
}

let doc: AliasDoc | undefined;
function aliases(): AliasDoc {
  if (!doc) doc = parseYaml(readFileSync(fileURLToPath(new URL('../../data/industry-aliases.yaml', import.meta.url)), 'utf8')) as AliasDoc;
  return doc;
}

const NAF_RE = /^\d{2}\.\d{2}[A-Z]$/;

export function resolveIndustry(input: string): IndustryResolution {
  const raw = input.trim();
  if (NAF_RE.test(raw.toUpperCase())) return { input, naf: [raw.toUpperCase()], keywords: [], inferred: false, unknown: false };
  const key = normalizeName(raw);
  for (const [id, a] of Object.entries(aliases().aliases)) {
    if (id === key.replace(/ /g, '_') || a.names.some((n) => normalizeName(n) === key)) {
      const keywords = a.keywords ?? [];
      return { input, alias: id, naf: a.naf, keywords, inferred: keywords.length > 0, unknown: false };
    }
  }
  return { input, naf: [], keywords: [raw], inferred: true, unknown: true };
}

export function resolveIndustries(inputs: string[] = []): IndustryResolution[] {
  return inputs.map(resolveIndustry);
}

export function listIndustryAliases(): Array<{ id: string; names: string[]; naf: string[]; keywords: string[] }> {
  return Object.entries(aliases().aliases).map(([id, a]) => ({ id, names: a.names, naf: a.naf, keywords: a.keywords ?? [] }));
}
