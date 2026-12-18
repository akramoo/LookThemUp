import type { RoleCategory } from '../core/domain.js';
import { normalizeName } from './names.js';

/** User-facing role terms (en/fr/ar) -> the Role Categories they ask for. */
const QUERY_ROLES: Array<{ terms: string[]; categories: RoleCategory[] }> = [
  { terms: ['ceo', 'chief executive officer', 'chief executive', 'pdg', 'president directeur general', 'directeur general', 'president', 'رئيس تنفيذي', 'مدير عام'], categories: ['ceo', 'managing_director'] },
  { terms: ['managing director', 'md', 'gerant', 'general manager', 'مدير'], categories: ['managing_director', 'ceo'] },
  { terms: ['founder', 'co-founder', 'cofounder', 'co founder', 'fondateur', 'cofondateur', 'co-fondateur', 'fondatrice', 'cofondatrice', 'مؤسس', 'مؤسسة', 'شريك مؤسس'], categories: ['founder'] },
  { terms: ['deputy ceo', 'directeur general delegue', 'coo'], categories: ['deputy_ceo'] },
  { terms: ['chair', 'chairman', 'chairwoman', 'president du conseil', 'رئيس مجلس الإدارة'], categories: ['chair'] },
  { terms: ['director', 'board member', 'administrateur', 'board', 'عضو مجلس الإدارة'], categories: ['board_member', 'chair'] },
  { terms: ['executive', 'executives', 'dirigeant', 'dirigeants', 'officer', 'leader', 'business leader', 'تنفيذي'], categories: ['ceo', 'managing_director', 'deputy_ceo', 'chair', 'executive', 'founder'] },
];

interface RoleResolution {
  input: string;
  categories: RoleCategory[];
  unknown: boolean;
}

function resolveRole(input: string): RoleResolution {
  const key = normalizeName(input).replace(/ /g, ' ');
  for (const r of QUERY_ROLES) if (r.terms.some((t) => normalizeName(t) === key)) return { input, categories: r.categories, unknown: false };
  return { input, categories: [], unknown: true };
}

export function resolveRoles(inputs: string[] = []): { categories: Set<RoleCategory>; unknown: string[]; founderRequested: boolean } {
  const categories = new Set<RoleCategory>();
  const unknown: string[] = [];
  for (const i of inputs) {
    const r = resolveRole(i);
    if (r.unknown) unknown.push(i);
    r.categories.forEach((c) => categories.add(c));
  }
  return { categories, unknown, founderRequested: categories.has('founder') };
}

/**
 * The Role Categories that answer a search for `requested`. Registries do not record founders, so a
 * search for founders alone is answered by CEOs and managing directors too. Empty: any role answers.
 */
export function rolesAnsweringSearch(requested: RoleCategory[]): Set<RoleCategory> {
  const answering = new Set(requested);
  if (answering.size === 1 && answering.has('founder')) {
    answering.add('ceo');
    answering.add('managing_director');
  }
  return answering;
}

const EXECUTIVE_ROLES: ReadonlySet<RoleCategory> = new Set(['ceo', 'managing_director', 'deputy_ceo', 'founder', 'chair', 'executive', 'board_member']);

/** Whether a Role Category is an executive or board role (what `executiveOnly` keeps; auditors and the rest are left out). */
export function isExecutiveRole(category: RoleCategory): boolean {
  return EXECUTIVE_ROLES.has(category);
}

/** Registry role labels (French RNE "qualité", English titles) -> Role Category. Order matters. */
const LABEL_RULES: Array<[RegExp, RoleCategory]> = [
  [/commissaire aux comptes|auditor/, 'auditor'],
  [/directeur general delegue|deputy (ceo|managing)/, 'deputy_ceo'],
  [/president du directoire|directeur general|president directeur general|pdg|chief executive|^ceo\b/, 'ceo'],
  [/president (du conseil|de conseil)|chair/, 'chair'],
  [/^president\b/, 'ceo'],
  [/gerant|managing director|general manager/, 'managing_director'],
  [/fondat|founder/, 'founder'],
  [/administrateur|membre du conseil|board|director$/, 'board_member'],
  [/membre du directoire|directeur|chief|officer|executive/, 'executive'],
];

export function categorizeRoleLabel(label: string): RoleCategory {
  const l = normalizeName(label);
  for (const [re, cat] of LABEL_RULES) if (re.test(l)) return cat;
  return 'other';
}
