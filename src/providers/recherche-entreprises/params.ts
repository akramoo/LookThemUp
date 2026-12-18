/** Normalised queries -> API Recherche d'entreprises request parameters. */
import type { NormalizedCompanyQuery, NormalizedPeopleQuery } from '../types.js';

/** One request of a people search, and what is known about the company filter it carries. */
export interface PeopleRequest {
  params: URLSearchParams;
  /** The industry filter of this request is a keyword guess, not a registry code. */
  industryInferred: boolean;
}

interface Variant {
  text?: string;
  naf: string[];
  inferred: boolean;
  label?: string;
}

export function inferredIndustryNote(v: Variant): string {
  return `Industry "${v.label}" matched by keyword "${v.text}" in company names (inferred, not registry-classified).`;
}

/** One request per keyword-based industry, one for all code-based industries together. */
export function queryVariants(text: string | undefined, industries: NormalizedPeopleQuery['industries'], keywords: string[]): Variant[] {
  const coded = industries.filter((i) => !i.inferred);
  const inferred = industries.filter((i) => i.inferred);
  const variants: Variant[] = [];
  const kwText = [text, ...keywords].filter(Boolean).join(' ') || undefined;
  if (coded.length || !inferred.length) variants.push({ text: kwText, naf: [...new Set(coded.flatMap((i) => i.naf))], inferred: false });
  for (const ind of inferred) {
    for (const kw of ind.keywords) variants.push({ text: [kwText, kw].filter(Boolean).join(' '), naf: ind.unknown ? [] : ind.naf, inferred: true, label: ind.input });
  }
  return variants;
}

type Scope = Pick<NormalizedCompanyQuery, 'regions' | 'departements' | 'postalCodes' | 'companySize'>;

function baseParams(q: Scope, status: 'active' | 'ceased' | 'any', text: string | undefined, naf: string[]): URLSearchParams {
  const p = new URLSearchParams();
  if (text) p.set('q', text);
  if (naf.length) p.set('activite_principale', naf.join(','));
  if (q.regions.length) p.set('region', q.regions.join(','));
  if (q.departements.length) p.set('departement', q.departements.join(','));
  if (q.postalCodes.length) p.set('code_postal', q.postalCodes.join(','));
  if (q.companySize) p.set('tranche_effectif_salarie', q.companySize);
  if (status === 'active') p.set('etat_administratif', 'A');
  if (status === 'ceased') p.set('etat_administratif', 'C');
  return p;
}

export function companyParams(q: NormalizedCompanyQuery, variant: Variant): URLSearchParams {
  return baseParams(q, q.status, variant.text, variant.naf);
}

function peopleParams(q: NormalizedPeopleQuery, text: string | undefined, naf: string[]): URLSearchParams {
  const status = q.companyStatus === 'any' && q.currentOnly ? 'active' : q.companyStatus;
  const p = baseParams(q, status, text, naf);
  p.set('type_personne', 'dirigeant');
  return p;
}

/** How a name splits into given names and family name, in the orders the registry may hold them. */
function nameSplits(name: string): Array<{ prenoms?: string; nom: string }> {
  const toks = name.split(/\s+/).filter(Boolean);
  if (toks.length < 2) return [{ nom: name }];
  return [
    { prenoms: toks.slice(0, -1).join(' '), nom: toks.at(-1)! },
    { prenoms: toks.slice(1).join(' '), nom: toks[0]! },
  ];
}

/** The requests of a people search, and the notes they call for. A name search takes precedence over company filters. */
export function peopleRequests(q: NormalizedPeopleQuery): { requests: PeopleRequest[]; notes: string[] } {
  if (q.name) {
    const naf = [...new Set(q.industries.flatMap((i) => i.naf))];
    const requests = q.nameVariants.slice(0, 3).flatMap((variant) =>
      nameSplits(variant).map(({ prenoms, nom }) => {
        const params = peopleParams(q, undefined, naf);
        params.set('nom_personne', nom);
        if (prenoms) params.set('prenoms_personne', prenoms);
        return { params, industryInferred: false };
      }),
    );
    return { requests, notes: [] };
  }
  const variants = queryVariants(q.company ?? q.registrationNumber, q.industries, q.keywords);
  return {
    requests: variants.map((v) => ({ params: peopleParams(q, v.text, v.naf), industryInferred: v.inferred })),
    notes: variants.filter((v) => v.inferred).map(inferredIndustryNote),
  };
}

/** The request listing one person's companies, narrowed to a birth month when it is known. */
export function personParams(fullName: string, birthYearMonth?: string): URLSearchParams {
  const { prenoms, nom } = nameSplits(fullName)[0]!;
  const params = new URLSearchParams({ nom_personne: nom });
  if (prenoms) params.set('prenoms_personne', prenoms);
  if (birthYearMonth) {
    const [y, m] = birthYearMonth.split('-').map(Number) as [number, number];
    params.set('date_naissance_personne_min', `${birthYearMonth}-01`);
    params.set('date_naissance_personne_max', `${birthYearMonth}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`);
  }
  return params;
}
