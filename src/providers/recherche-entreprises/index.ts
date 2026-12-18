/**
 * API Recherche d'entreprises (DINUM / Annuaire des Entreprises).
 * Docs: https://recherche-entreprises.api.gouv.fr/docs/  — open access, no key, 7 req/s per IP.
 * Company data comes from INSEE Sirene; officers ("dirigeants") from the INPI RNE.
 */
import type { Company, OfficerRecord } from '../../core/domain.js';
import type { HttpClient } from '../../extraction/http.js';
import { probeConnection, requireSiren } from '../translate.js';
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
import { BASE, PER_PAGE, PROVIDER_ID, type ReResponse } from './api.js';
import { toCompany, toOfficers } from './mapping.js';
import { companyParams, inferredIndustryNote, peopleRequests, personParams, queryVariants, type PeopleRequest } from './params.js';

export const RECHERCHE_ENTREPRISES_DESCRIPTOR: ProviderDescriptor = {
  id: PROVIDER_ID,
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

export class RechercheEntreprisesProvider implements Provider {
  readonly descriptor = RECHERCHE_ENTREPRISES_DESCRIPTOR;

  constructor(
    private readonly http: HttpClient,
    private readonly maxPages = 4,
  ) {}

  isConfigured(): boolean {
    return true;
  }

  checkConnection(_ctx: ProviderContext): Promise<ConnectionCheck> {
    return probeConnection(() => this.http.getJson<ReResponse>(`${BASE}/search?q=la%20poste&per_page=1`, { cache: false }), 'Reachable (no authentication required).');
  }

  async searchCompanies(q: NormalizedCompanyQuery, _ctx: ProviderContext): Promise<ProviderPage<Company>> {
    const notes: string[] = [];
    const companies = new Map<string, Company>();
    let hasMore = false;
    let total = 0;
    for (const variant of queryVariants(q.name ?? q.registrationNumber, q.industries, q.keywords)) {
      const params = companyParams(q, variant);
      params.set('page', String(q.page));
      params.set('per_page', String(Math.min(PER_PAGE, q.limit)));
      const res = await this.http.getJson<ReResponse>(`${BASE}/search?${params}`);
      total += res.total_results;
      hasMore ||= res.page < res.total_pages;
      for (const r of res.results) if (!companies.has(r.siren)) companies.set(r.siren, toCompany(r, variant.inferred));
      if (variant.inferred) notes.push(inferredIndustryNote(variant));
    }
    return { items: [...companies.values()].slice(0, q.limit), hasMore, total, notes };
  }

  async getCompany(registrationNumber: string, _ctx: ProviderContext): Promise<Company | null> {
    const siren = requireSiren(registrationNumber, PROVIDER_ID);
    const res = await this.http.getJson<ReResponse>(`${BASE}/search?q=${siren}&per_page=1`);
    const hit = res.results.find((r) => r.siren === siren);
    return hit ? toCompany(hit, false) : null;
  }

  /**
   * Officer Records of the companies the query finds, unfiltered: the officers of a company that
   * matched come with it, and the fan-out keeps those that answer the search. Each request reads
   * `maxPages` pages of companies, from the page the caller asked for.
   */
  async searchPeople(q: NormalizedPeopleQuery, _ctx: ProviderContext): Promise<ProviderPage<OfficerRecord>> {
    const { requests, notes } = peopleRequests(q);
    if (q.roleCategories.includes('founder')) notes.push('Founder status is not recorded in French registries; founders can only be confirmed from other sources. Registry results list CEOs/managers instead.');
    const records = new Map<string, OfficerRecord>();
    let hasMore = false;
    for (const request of requests) hasMore = (await this.readPages(request, (q.page - 1) * this.maxPages + 1, q, records)) || hasMore;
    if (hasMore) notes.push(`Stopped after ${this.maxPages} company pages per query; request page ${q.page + 1} for more.`);
    notes.push('Officers are listed without appointment dates; they reflect the current registry state.');
    return { items: [...records.values()], hasMore, notes };
  }

  /** Reads up to `maxPages` pages of one request into `records`. Whether more pages exist after the last one read. */
  private async readPages(request: PeopleRequest, startPage: number, q: NormalizedPeopleQuery, records: Map<string, OfficerRecord>): Promise<boolean> {
    for (let page = startPage; page < startPage + this.maxPages; page++) {
      request.params.set('page', String(page));
      request.params.set('per_page', String(PER_PAGE));
      const res = await this.http.getJson<ReResponse>(`${BASE}/search?${request.params}`);
      for (const r of res.results) {
        for (const o of toOfficers(r)) {
          if (q.industries.length) o.industryMatch = request.industryInferred ? 'inferred' : 'registry_code';
          records.set(o.id, o);
        }
      }
      if (res.page >= res.total_pages) return false;
    }
    return true;
  }

  /** Every officer row under this name; the fan-out keeps the looked-up person's. The birth month only narrows the request. */
  async getPersonAppointments(p: PersonLookup, _ctx: ProviderContext): Promise<OfficerRecord[]> {
    const params = personParams(p.fullName, p.birthYearMonth);
    params.set('per_page', String(PER_PAGE));
    const res = await this.http.getJson<ReResponse>(`${BASE}/search?${params}`);
    return res.results.flatMap(toOfficers);
  }
}
