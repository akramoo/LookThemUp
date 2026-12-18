/**
 * API Recherche d'entreprises (DINUM / Annuaire des Entreprises).
 * Docs: https://recherche-entreprises.api.gouv.fr/docs/  — open access, no key, 7 req/s per IP.
 * Company data comes from INSEE Sirene; officers ("dirigeants") from the INPI RNE.
 */
import type { Company, OfficerRecord } from '../../core/domain.js';
import { LookThemUpError } from '../../core/errors.js';
import { nowIso, stableId } from '../../core/ids.js';
import type { HttpClient } from '../../extraction/http.js';
import { nameSimilarity } from '../../normalization/names.js';
import { categorizeRoleLabel } from '../../normalization/roles.js';
import type {
  ConnectionCheck,
  NormalizedCompanyQuery,
  NormalizedPeopleQuery,
  PersonLookup,
  Provider,
  ProviderContext,
  ProviderDescriptor,
  ProviderPage,
} from '../types.js';

const BASE = 'https://recherche-entreprises.api.gouv.fr';
const PUBLIC_PAGE = 'https://annuaire-entreprises.data.gouv.fr/entreprise/';
const PER_PAGE = 25;

export const RECHERCHE_ENTREPRISES_DESCRIPTOR: ProviderDescriptor = {
  id: 'recherche-entreprises',
  name: "API Recherche d'entreprises (Annuaire des Entreprises)",
  website: 'https://annuaire-entreprises.data.gouv.fr',
  docsUrl: 'https://recherche-entreprises.api.gouv.fr/docs/',
  lineages: ['sirene', 'rne'],
  countries: ['FR'],
  auth: { kind: 'none', envVars: [], notes: 'Open access, no account or key.' },
  capabilities: { searchCompanies: true, getCompany: true, searchPeople: true, personAppointments: true, appointmentDates: false },
  supportedFilters: {
    people: ['name', 'roles', 'company', 'registrationNumber', 'countries', 'regions', 'departements', 'postalCodes', 'industries', 'keywords', 'companyStatus', 'currentOnly', 'companySize'],
    companies: ['name', 'registrationNumber', 'countries', 'regions', 'departements', 'postalCodes', 'industries', 'keywords', 'status', 'companySize'],
  },
  dataFields: ['siren', 'name', 'naf', 'status', 'creationDate', 'headquarters', 'sizeBand', 'officers(name, role)'],
  rateLimit: { requestsPerSecond: 7, concurrency: 3, notes: '7 req/s per IP, 30 req/s per ASN; 429 with Retry-After.' },
  integrationStatus: 'live-tested',
  license: 'Licence Ouverte 2.0 (Etalab). Officer data originates from the INPI RNE, whose personal-data reuse conditions apply.',
  limitations: [
    'France only.',
    'Officers have no appointment start/end dates and only current officers are listed.',
    'Founder status is not recorded in the registry.',
    'Max 25 results per page; total results capped at 10,000 per query.',
    'Non-diffusible companies are excluded; officers who opposed publication appear as [PROTÉGÉ] and are skipped.',
  ],
};

interface ReDirigeant {
  type_dirigeant?: string;
  nom?: string | null;
  prenoms?: string | null;
  date_de_naissance?: string | null;
  qualite?: string | null;
  siren?: string;
  denomination?: string;
}
interface ReResult {
  siren: string;
  nom_complet?: string;
  nom_raison_sociale?: string | null;
  activite_principale?: string | null;
  etat_administratif?: string;
  date_creation?: string | null;
  tranche_effectif_salarie?: string | null;
  opposition_diffusion_commerciale?: boolean;
  siege?: { libelle_commune?: string | null; code_postal?: string | null; region?: string | null; departement?: string | null; adresse?: string | null };
  dirigeants?: ReDirigeant[];
}
interface ReResponse {
  results: ReResult[];
  total_results: number;
  page: number;
  per_page: number;
  total_pages: number;
}

function titleCase(s: string): string {
  return s.toLowerCase().replace(/(^|[\s\-'’])(\p{L})/gu, (_m, sep: string, c: string) => sep + c.toUpperCase());
}

export class RechercheEntreprisesProvider implements Provider {
  readonly descriptor = RECHERCHE_ENTREPRISES_DESCRIPTOR;

  constructor(
    private readonly http: HttpClient,
    private readonly maxPages = 4,
  ) {}

  isConfigured(): boolean {
    return true;
  }

  async checkConnection(_ctx: ProviderContext): Promise<ConnectionCheck> {
    const t = Date.now();
    try {
      await this.http.getJson<ReResponse>(`${BASE}/search?q=la%20poste&per_page=1`, { cache: false });
      return { ok: true, status: 'ok', message: 'Reachable (no authentication required).', latencyMs: Date.now() - t };
    } catch (err) {
      return errorToCheck(err);
    }
  }

  // ---------- companies ----------

  async searchCompanies(q: NormalizedCompanyQuery, _ctx: ProviderContext): Promise<ProviderPage<Company>> {
    const notes: string[] = [];
    const companies = new Map<string, Company>();
    let hasMore = false;
    let total = 0;
    for (const variant of this.queryVariants(q.name ?? q.registrationNumber, q.industries, q.keywords)) {
      const params = this.baseParams(q, variant.text, variant.naf);
      params.set('page', String(q.page));
      params.set('per_page', String(Math.min(PER_PAGE, q.limit)));
      const res = await this.http.getJson<ReResponse>(`${BASE}/search?${params}`);
      total += res.total_results;
      hasMore ||= res.page < res.total_pages;
      for (const r of res.results) if (!companies.has(r.siren)) companies.set(r.siren, this.toCompany(r, variant.inferred));
      if (variant.inferred) notes.push(`Industry "${variant.label}" matched by keyword "${variant.text}" in company names (inferred, not registry-classified).`);
    }
    return { items: [...companies.values()].slice(0, q.limit), hasMore, total, notes };
  }

  async getCompany(registrationNumber: string, _ctx: ProviderContext): Promise<Company | null> {
    const siren = registrationNumber.replace(/\s/g, '').slice(0, 9);
    if (!/^\d{9}$/.test(siren)) {
      throw new LookThemUpError('INVALID_INPUT', `Not a SIREN/SIRET: ${registrationNumber}`, { provider: this.descriptor.id });
    }
    const res = await this.http.getJson<ReResponse>(`${BASE}/search?q=${siren}&per_page=1`);
    const hit = res.results.find((r) => r.siren === siren);
    return hit ? this.toCompany(hit, false) : null;
  }

  // ---------- people ----------

  async searchPeople(q: NormalizedPeopleQuery, _ctx: ProviderContext): Promise<ProviderPage<OfficerRecord>> {
    const notes: string[] = [];
    const out = new Map<string, OfficerRecord>();
    let hasMore = false;

    const want = new Set(q.roleCategories);
    const accept = (o: OfficerRecord) => {
      if (o.personKind !== 'natural') return false;
      if (want.size && !want.has(o.roleCategory)) return false;
      if (q.name && !q.nameVariants.some((v) => nameSimilarity(v, o.fullName).score >= 0.88)) return false;
      return true;
    };

    if (q.roleCategories.includes('founder')) {
      notes.push('Founder status is not recorded in French registries; founders can only be confirmed from other sources. Registry results list CEOs/managers instead.');
      if (want.size === 1) ['ceo', 'managing_director'].forEach((c) => want.add(c as never));
    }

    const requests: URLSearchParams[] = [];
    if (q.name) {
      for (const v of q.nameVariants.slice(0, 3)) {
        const toks = v.split(/\s+/).filter(Boolean);
        if (toks.length >= 2) {
          const splits: Array<[string, string]> = [
            [toks.slice(0, -1).join(' '), toks.at(-1)!],
            [toks.slice(1).join(' '), toks[0]!],
          ];
          for (const [prenoms, nom] of splits) {
            const p = this.peopleParams(q, undefined, this.allNaf(q));
            p.set('nom_personne', nom);
            p.set('prenoms_personne', prenoms);
            requests.push(p);
          }
        } else {
          const p = this.peopleParams(q, undefined, this.allNaf(q));
          p.set('nom_personne', v);
          requests.push(p);
        }
      }
    } else {
      for (const variant of this.queryVariants(q.company ?? q.registrationNumber, q.industries, q.keywords)) {
        if (variant.inferred) notes.push(`Industry "${variant.label}" matched by keyword "${variant.text}" in company names (inferred, not registry-classified).`);
        requests.push(this.peopleParams(q, variant.text, variant.naf, variant.inferred));
      }
    }

    const startPage = (q.page - 1) * this.maxPages + 1;
    for (const base of requests) {
      const inferred = base.get('_inferred') === '1';
      base.delete('_inferred');
      for (let page = startPage; page < startPage + this.maxPages; page++) {
        base.set('page', String(page));
        base.set('per_page', String(PER_PAGE));
        const res = await this.http.getJson<ReResponse>(`${BASE}/search?${base}`);
        for (const r of res.results) {
          for (const o of this.toOfficers(r)) {
            if (!accept(o)) continue;
            if (q.industries.length) o.industryMatch = inferred ? 'inferred' : 'registry_code';
            out.set(o.id, o);
          }
        }
        const more = res.page < res.total_pages;
        if (!more) break;
        if (out.size >= q.limit) {
          hasMore = true;
          break;
        }
        if (page === startPage + this.maxPages - 1) hasMore = true;
      }
      if (out.size >= q.limit) {
        hasMore = true;
        break;
      }
    }
    if (hasMore) notes.push(`Stopped after ${this.maxPages} company pages per query; request page ${q.page + 1} for more.`);
    notes.push('Officers are listed without appointment dates; they reflect the current registry state.');
    return { items: [...out.values()].slice(0, q.limit), hasMore, notes };
  }

  async getPersonAppointments(p: PersonLookup, _ctx: ProviderContext): Promise<OfficerRecord[]> {
    const toks = p.fullName.split(/\s+/).filter(Boolean);
    const params = new URLSearchParams();
    if (toks.length >= 2) {
      params.set('nom_personne', toks.at(-1)!);
      params.set('prenoms_personne', toks.slice(0, -1).join(' '));
    } else params.set('nom_personne', p.fullName);
    if (p.birthYearMonth) {
      const [y, m] = p.birthYearMonth.split('-').map(Number) as [number, number];
      const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
      params.set('date_naissance_personne_min', `${p.birthYearMonth}-01`);
      params.set('date_naissance_personne_max', `${p.birthYearMonth}-${String(last).padStart(2, '0')}`);
    }
    params.set('per_page', String(PER_PAGE));
    const res = await this.http.getJson<ReResponse>(`${BASE}/search?${params}`);
    return res.results.flatMap((r) =>
      this.toOfficers(r).filter(
        (o) =>
          o.personKind === 'natural' &&
          nameSimilarity(p.fullName, o.fullName).score >= 0.9 &&
          (!p.birthYearMonth || o.hints?.birthYearMonth === p.birthYearMonth),
      ),
    );
  }

  // ---------- mapping ----------

  private allNaf(q: NormalizedPeopleQuery): string[] {
    return [...new Set(q.industries.flatMap((i) => i.naf))];
  }

  /** One request per keyword-based industry, one for all code-based industries together. */
  private queryVariants(text: string | undefined, industries: NormalizedPeopleQuery['industries'], keywords: string[]) {
    const coded = industries.filter((i) => !i.inferred);
    const inferred = industries.filter((i) => i.inferred);
    const variants: Array<{ text?: string; naf: string[]; inferred: boolean; label?: string }> = [];
    const kwText = [text, ...keywords].filter(Boolean).join(' ') || undefined;
    if (coded.length || !inferred.length) variants.push({ text: kwText, naf: [...new Set(coded.flatMap((i) => i.naf))], inferred: false });
    for (const ind of inferred) {
      for (const kw of ind.keywords) variants.push({ text: [kwText, kw].filter(Boolean).join(' '), naf: ind.unknown ? [] : ind.naf, inferred: true, label: ind.input });
    }
    return variants;
  }

  private baseParams(q: { regions: string[]; departements: string[]; postalCodes: string[]; companySize?: string }, text: string | undefined, naf: string[]): URLSearchParams {
    const p = new URLSearchParams();
    if (text) p.set('q', text);
    if (naf.length) p.set('activite_principale', naf.join(','));
    if (q.regions.length) p.set('region', q.regions.join(','));
    if (q.departements.length) p.set('departement', q.departements.join(','));
    if (q.postalCodes.length) p.set('code_postal', q.postalCodes.join(','));
    if (q.companySize) p.set('tranche_effectif_salarie', q.companySize);
    const status = (q as NormalizedCompanyQuery).status;
    if (status === 'active') p.set('etat_administratif', 'A');
    if (status === 'ceased') p.set('etat_administratif', 'C');
    return p;
  }

  private peopleParams(q: NormalizedPeopleQuery, text: string | undefined, naf: string[], inferred = false): URLSearchParams {
    const p = this.baseParams(q, text, naf);
    const status = q.companyStatus === 'any' ? (q.currentOnly ? 'active' : 'any') : q.companyStatus;
    if (status === 'active') p.set('etat_administratif', 'A');
    if (status === 'ceased') p.set('etat_administratif', 'C');
    p.set('type_personne', 'dirigeant');
    if (inferred) p.set('_inferred', '1');
    return p;
  }

  private toCompany(r: ReResult, industryInferred: boolean): Company {
    const retrievedAt = nowIso();
    const url = PUBLIC_PAGE + r.siren;
    return {
      id: stableId('co', 'FR', r.siren),
      name: r.nom_complet ?? r.nom_raison_sociale ?? r.siren,
      registrationNumber: r.siren,
      registrationScheme: 'SIREN',
      country: 'FR',
      jurisdiction: 'FR',
      industryCodes: r.activite_principale ? [{ scheme: 'NAF', code: r.activite_principale, label: industryInferred ? 'industry inferred by keyword' : undefined }] : [],
      status: r.etat_administratif === 'A' ? 'active' : r.etat_administratif === 'C' ? 'ceased' : 'unknown',
      creationDate: r.date_creation ?? undefined,
      headquarters: r.siege
        ? { city: r.siege.libelle_commune ?? undefined, postalCode: r.siege.code_postal ?? undefined, region: r.siege.region ?? undefined, departement: r.siege.departement ?? undefined }
        : undefined,
      registryUrl: url,
      sizeBand: r.tranche_effectif_salarie ?? undefined,
      commercialReuseOpposed: r.opposition_diffusion_commerciale ?? undefined,
      officers: this.toOfficers(r),
      provenance: [{ provider: this.descriptor.id, lineage: 'sirene', sourceUrl: url, retrievedAt, providerRecordId: r.siren, license: 'Licence Ouverte 2.0' }],
      conflicts: [],
    };
  }

  private toOfficers(r: ReResult): OfficerRecord[] {
    const retrievedAt = nowIso();
    const url = PUBLIC_PAGE + r.siren;
    const company = {
      name: r.nom_complet ?? r.nom_raison_sociale ?? r.siren,
      registrationNumber: r.siren,
      registrationScheme: 'SIREN',
      country: 'FR',
      industryCode: r.activite_principale ?? undefined,
    };
    const out: OfficerRecord[] = [];
    for (const d of r.dirigeants ?? []) {
      const role = d.qualite ?? 'Unspecified';
      if (d.type_dirigeant === 'personne morale') {
        if (!d.denomination) continue;
        out.push({
          id: stableId('off', this.descriptor.id, r.siren, d.siren, d.denomination, role),
          personKind: 'legal',
          fullName: d.denomination,
          originalName: d.denomination,
          role,
          roleCategory: categorizeRoleLabel(role),
          company,
          current: true,
          provenance: { provider: this.descriptor.id, lineage: 'rne', sourceUrl: url, retrievedAt, providerRecordId: d.siren, license: 'Licence Ouverte 2.0' },
        });
        continue;
      }
      const nom = d.nom?.trim();
      const prenoms = d.prenoms?.trim() ?? '';
      if (!nom || /prot[ée]g[ée]/i.test(`${nom} ${prenoms}`)) continue; // opposed to publication
      const first = prenoms.split(/\s+/)[0] ?? '';
      const fullName = titleCase(`${first} ${nom}`.trim());
      out.push({
        id: stableId('off', this.descriptor.id, r.siren, nom, prenoms, role),
        personKind: 'natural',
        fullName,
        givenNames: titleCase(prenoms) || undefined,
        familyName: titleCase(nom),
        originalName: `${prenoms} ${nom}`.trim(),
        role,
        roleCategory: categorizeRoleLabel(role),
        company,
        current: true,
        commercialReuseOpposed: r.opposition_diffusion_commerciale ?? undefined,
        provenance: { provider: this.descriptor.id, lineage: 'rne', sourceUrl: url, retrievedAt, license: 'Licence Ouverte 2.0 (RNE data)' },
        hints: d.date_de_naissance && /^\d{4}-\d{2}/.test(d.date_de_naissance) ? { birthYearMonth: d.date_de_naissance.slice(0, 7) } : undefined,
      });
    }
    return out;
  }
}

export function errorToCheck(err: unknown): ConnectionCheck {
  if (err instanceof LookThemUpError) {
    const status: ConnectionCheck['status'] =
      err.code === 'AUTH_FAILED' ? 'auth_failed'
      : err.code === 'ACCESS_DENIED' || err.code === 'ACCOUNT_RESTRICTED' ? 'access_denied'
      : err.code === 'RATE_LIMITED' || err.code === 'QUOTA_EXCEEDED' ? 'rate_limited'
      : err.code === 'NETWORK_ERROR' || err.code === 'TIMEOUT' ? 'unreachable'
      : err.code === 'CONFIG_MISSING' ? 'not_configured'
      : 'error';
    return { ok: false, status, message: err.message, hint: err.hint };
  }
  return { ok: false, status: 'error', message: String(err) };
}
