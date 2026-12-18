/**
 * Multilingual name handling: Unicode, French accents, Arabic script, transliteration skeletons,
 * curated spelling variants and Jaro-Winkler similarity.
 *
 * All of this is for SEARCH EXPANSION and SCORING only. Two similar names never make one Person
 * (see GLOSSARY: Strong Identifier, Candidate Match), and a name never says anything about a
 * person's background (ADR-0001).
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parse as parseYaml } from 'yaml';

const ARABIC_RE = /[؀-ۿݐ-ݿࢠ-ࣿ]/;

export function hasArabic(s: string): boolean {
  return ARABIC_RE.test(s);
}

/** Arabic script normalisation: diacritics, tatweel, alef/ya/ta-marbuta forms. */
export function normalizeArabic(s: string): string {
  return s
    .normalize('NFKC')
    .replace(/[ً-ٰٟۖ-ۭ]/g, '') // tashkeel & Quranic marks
    .replace(/ـ/g, '') // tatweel
    .replace(/[آأإٱ]/g, 'ا') // alef forms -> ا
    .replace(/ة/g, 'ه') // ة -> ه
    .replace(/ى/g, 'ي') // ى -> ي
    .replace(/ؤ/g, 'و') // ؤ -> و
    .replace(/ئ/g, 'ي') // ئ -> ي
    .replace(/\s+/g, ' ')
    .trim();
}

/** Latin normalisation: lower case, accents stripped, punctuation to spaces. */
export function normalizeLatin(s: string): string {
  return s
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[’'`´ʼ]/g, '')
    .replace(/[^a-z0-9؀-ۿ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Normalised display-insensitive form, script preserved. */
export function normalizeName(s: string): string {
  return hasArabic(s) ? normalizeArabic(s) : normalizeLatin(s);
}

export function nameTokens(s: string): string[] {
  return normalizeName(s).split(' ').filter(Boolean);
}

/** Token-order-insensitive key: "HAESSLER François" == "francois haessler". */
export function nameKey(s: string): string {
  return nameTokens(s).sort().join(' ');
}

// ---------- transliteration skeleton ----------

const ARABIC_TO_LATIN: Record<string, string> = {
  'ا': 'a', 'ب': 'b', 'ت': 't', 'ث': 't', 'ج': 'j', 'ح': 'h', 'خ': 'k', 'د': 'd',
  'ذ': 'd', 'ر': 'r', 'ز': 'z', 'س': 's', 'ش': 's', 'ص': 's', 'ض': 'd', 'ط': 't',
  'ظ': 'z', 'ع': '', 'غ': 'g', 'ف': 'f', 'ق': 'k', 'ك': 'k', 'ل': 'l', 'م': 'm',
  'ن': 'n', 'ه': 'h', 'و': 'w', 'ي': 'y', 'ء': '',
};

function arabicTokenSkeleton(tok: string): string {
  let out = '';
  [...tok].forEach((ch, i) => {
    const m = ARABIC_TO_LATIN[ch] ?? '';
    if (ch === 'و' || ch === 'ي') out += i === 0 ? m : ''; // و/ي are vowels mid-word
    else if (ch === 'ا' || ch === 'ع') out += i === 0 ? 'a' : '';
    else if (ch === 'ه' && i === tok.length - 1 && i > 0) out += ''; // final ه (from ة)
    else out += m;
  });
  return collapse(out);
}

function latinTokenSkeleton(tok: string): string {
  let t = tok
    .replace(/^(abdel|abdul|abdal|abdoul|abdou)/, 'abd')
    .replace(/ch|sh|sch/g, 's')
    .replace(/c([eiy])/g, 's$1')
    .replace(/c/g, 'k')
    .replace(/q/g, 'k')
    .replace(/kh/g, 'k')
    .replace(/dj/g, 'j')
    .replace(/dh/g, 'd')
    .replace(/th/g, 't')
    .replace(/gh/g, 'g')
    .replace(/ph/g, 'f')
    .replace(/ou/g, 'w')
    .replace(/h$/, '');
  const first = t[0] ?? '';
  const head = /[aeiouy]/.test(first) ? (first === 'y' ? 'y' : first === 'w' ? 'w' : 'a') : first;
  // Mid-word "w" from "ou" was a vowel: Youssef -> yssf; but word-initial "ou" (Oualid) is the consonant w.
  const rest = t.slice(1).replace(/[aeiouyw]/g, '');
  t = head + rest;
  return collapse(t);
}

function collapse(s: string): string {
  return s.replace(/(.)\1+/g, '$1');
}

const PARTICLES = new Set(['el', 'al', 'ul', 'ال']);
const FILIATION = new Set(['ben', 'bin', 'ibn', 'ould', 'بن', 'ابن']);

/** Phonetic-ish key that makes common transliterations of the same Arabic name collide. */
export function skeletonTokens(s: string): string[] {
  const toks = nameTokens(s);
  const out: string[] = [];
  for (const tok of toks) {
    if (PARTICLES.has(tok)) continue;
    if (FILIATION.has(tok)) {
      out.push('bn');
      continue;
    }
    if (hasArabic(tok)) {
      const noArticle = tok.startsWith('ال') && tok.length > 3 ? tok.slice(2) : tok;
      out.push(arabicTokenSkeleton(noArticle));
      continue;
    }
    // "Abdelkader" is written as one token in French, as "Abd al-Qadir" in English.
    const abd = /^abd(?:el|ul|al|oul|ou|e)?(.{3,})$/.exec(tok);
    if (abd) {
      out.push('abd', latinTokenSkeleton(abd[1]!));
      continue;
    }
    out.push(latinTokenSkeleton(tok));
  }
  return out.filter(Boolean);
}

export function skeletonKey(s: string): string {
  return skeletonTokens(s).sort().join(' ');
}

// ---------- Jaro-Winkler ----------

export function jaroWinkler(a: string, b: string): number {
  if (a === b) return 1;
  if (!a.length || !b.length) return 0;
  const range = Math.max(0, Math.floor(Math.max(a.length, b.length) / 2) - 1);
  const am = Array.from({ length: a.length }, () => false);
  const bm = Array.from({ length: b.length }, () => false);
  let matches = 0;
  for (let i = 0; i < a.length; i++) {
    for (let j = Math.max(0, i - range); j < Math.min(b.length, i + range + 1); j++) {
      if (bm[j] || a[i] !== b[j]) continue;
      am[i] = bm[j] = true;
      matches++;
      break;
    }
  }
  if (!matches) return 0;
  let t = 0;
  let k = 0;
  for (let i = 0; i < a.length; i++) {
    if (!am[i]) continue;
    while (!bm[k]) k++;
    if (a[i] !== b[k]) t++;
    k++;
  }
  const jaro = (matches / a.length + matches / b.length + (matches - t / 2) / matches) / 3;
  let prefix = 0;
  while (prefix < 4 && a[prefix] === b[prefix]) prefix++;
  return jaro + prefix * 0.1 * (1 - jaro);
}

interface NameSimilarity {
  score: number;
  exact: boolean;
  skeletonEqual: boolean;
}

/** Similarity of two full names, insensitive to token order, accents and common transliterations. */
function nameSimilarity(a: string, b: string): NameSimilarity {
  const ka = nameKey(a);
  const kb = nameKey(b);
  const exact = ka === kb;
  const sa = skeletonKey(a);
  const sb = skeletonKey(b);
  const skeletonEqual = sa.length > 0 && sa === sb;
  const score = exact ? 1 : Math.max(jaroWinkler(ka, kb), skeletonEqual ? 0.95 : jaroWinkler(sa, sb) * 0.95);
  return { score, exact, skeletonEqual };
}

/** Registries list every given name, other sources only the usual one: one name's tokens contained in the other's, two tokens at least. */
function tokensContained(a: string, b: string): boolean {
  const ta = new Set(nameTokens(a));
  const tb = new Set(nameTokens(b));
  const [small, big] = ta.size <= tb.size ? [ta, tb] : [tb, ta];
  if (small.size < 2) return false;
  for (const t of small) if (!big.has(t)) return false;
  return true;
}

// ---------- match intents ----------
//
// Callers ask a question ("is this the same person name?"), never compare a raw score. Every
// threshold lives here, one per decision that differs on purpose.

/** A result for a searched name: loose, because the search already narrowed by registry query. */
const SEARCH_HIT_MIN_SCORE = 0.88;
/** Looking a person up by name, or re-checking a known appointment against another source. */
const SAME_PERSON_NAME_MIN_SCORE = 0.9;
/** Two Persons that stay separate but are worth flagging. Never a merge (Strong Identifier only). */
const POSSIBLE_SAME_PERSON_MIN_SCORE = 0.88;
/** A company name against a query that is not a substring of it. */
const SAME_COMPANY_MIN_SCORE = 0.85;

/**
 * Same name or same name key: the Strong Identifier name test (with a birth month), cross-referencing
 * by company and Suppression List matching. Exact, no scoring.
 */
export function isSameName(a: string, b: string): boolean {
  return nameKey(a) === nameKey(b) || tokensContained(a, b);
}

/** The name of a looked-up or re-checked person matches the one we hold: same name, or a transliteration/accent variant. */
export function isSamePersonName(a: string, b: string): boolean {
  return isSameName(a, b) || nameSimilarity(a, b).score >= SAME_PERSON_NAME_MIN_SCORE;
}

/** A provider result belongs to a searched name, given the search's spelling variants. */
export function isSearchNameHit(variants: string[], name: string): boolean {
  return variants.some((v) => nameSimilarity(v, name).score >= SEARCH_HIT_MIN_SCORE);
}

export interface PossibleSamePerson {
  /** `same-name`: identical or contained names. `similar-name`: a spelling variant. */
  kind: 'same-name' | 'similar-name';
  score: number;
  skeletonEqual: boolean;
}

/** Candidate Match intent: are two separate Persons similar enough to flag? `undefined` when they are not. */
export function possibleSamePerson(a: string, b: string): PossibleSamePerson | undefined {
  const sim = nameSimilarity(a, b);
  if (isSameName(a, b)) return { kind: 'same-name', score: sim.score, skeletonEqual: sim.skeletonEqual };
  if (sim.score < POSSIBLE_SAME_PERSON_MIN_SCORE) return undefined;
  return { kind: 'similar-name', score: sim.score, skeletonEqual: sim.skeletonEqual };
}

/** A company name answers a query: it contains it, or spells it closely. */
export function isSameCompany(name: string, query: string): boolean {
  return normalizeName(name).includes(normalizeName(query)) || nameSimilarity(name, query).score >= SAME_COMPANY_MIN_SCORE;
}

// ---------- companies ----------

/** The SIREN in a company reference written as a registration number (SIREN or SIRET, any spacing), if it is one. */
export function sirenOf(reference: string): string | undefined {
  const digits = reference.replace(/\s/g, '');
  return /^\d{9}/.test(digits) ? digits.slice(0, 9) : undefined;
}

/** Whether a company is the one a reference names: by registration number, or by name the way the app matches companies. */
export function companyMatches(company: { name: string; registrationNumber?: string }, reference: string): boolean {
  const siren = sirenOf(reference);
  if (siren) return company.registrationNumber?.replace(/\s/g, '') === siren;
  return isSameCompany(company.name, reference);
}

// ---------- curated variants ----------

let variantIndex: Map<string, string[]> | undefined;

function loadVariants(): Map<string, string[]> {
  if (variantIndex) return variantIndex;
  const path = fileURLToPath(new URL('../../data/name-variants.yaml', import.meta.url));
  const doc = parseYaml(readFileSync(path, 'utf8')) as { groups: string[][] };
  variantIndex = new Map();
  for (const group of doc.groups) {
    for (const v of group) variantIndex.set(normalizeName(v), group);
  }
  return variantIndex;
}

/** Spellings of one name token from the curated table (including the token itself). */
export function tokenVariants(token: string): string[] {
  const group = loadVariants().get(normalizeName(token));
  return group ? [...new Set([token, ...group])] : [token];
}

/**
 * Alternative spellings to SEARCH for. Arabic-script input yields Latin forms (registries store Latin).
 * Bounded to keep fan-out small.
 */
export function searchVariants(fullName: string, max = 6): string[] {
  const toks = fullName.trim().split(/\s+/).filter(Boolean);
  let combos: string[][] = [[]];
  for (const tok of toks) {
    let vs = tokenVariants(tok);
    if (hasArabic(tok)) {
      const latin = vs.filter((v) => !hasArabic(v));
      vs = latin.length ? latin : [transliterateArabic(tok)];
    }
    const next: string[][] = [];
    for (const c of combos) for (const v of vs) next.push([...c, v]);
    combos = next.slice(0, 50);
  }
  const out = [...new Set(combos.map((c) => c.join(' ')))];
  const original = hasArabic(fullName) ? [] : [fullName];
  return [...new Set([...original, ...out])].slice(0, max);
}

const TRANSLIT: Record<string, string> = {
  'ا': 'a', 'ب': 'b', 'ت': 't', 'ث': 'th', 'ج': 'dj', 'ح': 'h', 'خ': 'kh', 'د': 'd',
  'ذ': 'dh', 'ر': 'r', 'ز': 'z', 'س': 's', 'ش': 'ch', 'ص': 's', 'ض': 'd', 'ط': 't',
  'ظ': 'z', 'ع': 'a', 'غ': 'gh', 'ف': 'f', 'ق': 'k', 'ك': 'k', 'ل': 'l', 'م': 'm',
  'ن': 'n', 'ه': 'h', 'و': 'ou', 'ي': 'i', 'ء': '',
};

/** Simple French-style romanisation for tokens missing from the variant table. */
export function transliterateArabic(s: string): string {
  const n = normalizeArabic(s);
  const out = [...n].map((ch) => (ch === ' ' ? ' ' : (TRANSLIT[ch] ?? ''))).join('');
  return out.replace(/(^|\s)(\S)/g, (_m, sp: string, c: string) => sp + c.toUpperCase());
}
