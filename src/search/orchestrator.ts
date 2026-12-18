/**
 * Search orchestration: normalises queries, runs each operation through the provider fan-out
 * (selection, failure isolation and ProviderReports live there), and hands what was found to Result
 * Set assembly (`assembly.ts`), which clusters, applies the Suppression List and stores the Result Set.
 */
import type { Company, OfficerRecord, ProviderReport, ResultSet } from '../core/domain.js';
import { LookThemUpError } from '../core/errors.js';
import type { AppConfig } from '../config/index.js';
import type { Logger } from '../logging/index.js';
import { resolveCountries } from '../normalization/geo.js';
import { isSameName, searchVariants } from '../normalization/names.js';
import type { Storage } from '../storage/db.js';
import type { SuppressionList } from '../suppression/index.js';
import { companyKey } from '../verification/clustering.js';
import type { CompanyFilter, NormalizedCompanyQuery, NormalizedPeopleQuery, PeopleFilter, Provider } from '../providers/types.js';
import { ResultSetAssembler } from './assembly.js';
import { answersPeopleSearch, isLookedUpPerson } from './answers.js';
import { ProviderFanOut, mergeReports, type FanOutResult } from './fanout.js';
import { COMPANY_FILTERS, PEOPLE_FILTERS, applyFilters, narrowingFilters, type FilterContext } from './filters.js';
import type { CompanyQueryInput, PeopleQueryInput } from './queries.js';

const NO_PROVIDER_WARNING = 'No provider could run this search. See providerReports for why.';

export interface OrchestratorDeps {
  config: AppConfig;
  providers: Provider[];
  storage: Storage;
  suppression: SuppressionList;
  logger: Logger;
}

export class Orchestrator {
  private readonly fanOut: ProviderFanOut;
  readonly assembler: ResultSetAssembler;

  constructor(private readonly deps: OrchestratorDeps) {
    this.fanOut = new ProviderFanOut({ providers: deps.providers, settings: deps.config.providers, logger: deps.logger });
    this.assembler = new ResultSetAssembler({
      suppression: deps.suppression,
      storage: deps.storage,
      freshnessDays: deps.config.verification.freshnessDays,
      retentionDays: deps.config.retention.resultSetDays,
    });
  }

  get providers(): Provider[] {
    return this.deps.providers;
  }

  // ---------- normalisation ----------

  private normalizePeople(input: PeopleQueryInput): { q: NormalizedPeopleQuery; warnings: string[]; requested: PeopleFilter[] } {
    const { fields, warnings, requested } = applyFilters(PEOPLE_FILTERS, input, this.filterContext());
    const q = { ...fields, limit: input.limit ?? this.deps.config.defaults.limit, page: input.page ?? 1 } as NormalizedPeopleQuery;
    return { q, warnings, requested };
  }

  private normalizeCompanies(input: CompanyQueryInput): { q: NormalizedCompanyQuery; warnings: string[]; requested: CompanyFilter[] } {
    const { fields, warnings, requested } = applyFilters(COMPANY_FILTERS, input, this.filterContext());
    const q = { ...fields, limit: input.limit ?? this.deps.config.defaults.limit, page: input.page ?? 1 } as NormalizedCompanyQuery;
    return { q, warnings, requested };
  }

  private filterContext(): FilterContext {
    return { defaults: this.deps.config.defaults, geoGroups: this.deps.config.geoGroups };
  }

  // ---------- searches ----------

  async searchPeople(input: PeopleQueryInput, opts: { save?: boolean; profile?: string; extraWarnings?: string[] } = {}): Promise<ResultSet> {
    const c = await this.collectPeople(input);
    return this.assembler.assemble({
      kind: 'people',
      query: input,
      officerRecords: c.records,
      companies: [],
      providerReports: c.reports,
      warnings: [...c.warnings, ...(opts.extraWarnings ?? [])],
      options: { minimumStatus: input.minimumStatus, save: opts.save, profile: opts.profile, limit: c.limit },
    });
  }

  /** Runs a people query on every eligible provider and returns the raw Officer Records. */
  async collectPeople(input: PeopleQueryInput): Promise<{ records: OfficerRecord[]; reports: ProviderReport[]; warnings: string[]; limit: number }> {
    const { q, warnings, requested } = this.normalizePeople(input);
    const found = await this.fanOut.run({
      capability: 'searchPeople',
      countries: q.countries,
      only: input.providers,
      filters: { requested, supported: (d) => d.supportedFilters.people, narrowing: narrowingFilters(PEOPLE_FILTERS) },
      accept: answersPeopleSearch(q),
      run: (p) => p.searchPeople!(q, { logger: this.deps.logger }),
    });
    if (!found.eligible) warnings.push(NO_PROVIDER_WARNING);
    const records = found.items;
    let reports = found.reports;
    if (input.crossReference !== false) {
      const corroboration = await this.crossReference(records, q.countries, input.providers);
      records.push(...corroboration.items);
      reports = mergeReports(reports, corroboration.reports);
    }
    return { records, reports, warnings, limit: q.limit };
  }

  /**
   * Asks providers of other lineages about the companies already found, and keeps only records
   * naming the same person at the same company. They corroborate; they never add new people.
   */
  private async crossReference(records: OfficerRecord[], countries: string[], only?: string[]): Promise<FanOutResult<OfficerRecord>> {
    const companies = [...new Map(records.map((r) => [companyKey(r), r.company])).values()];
    if (!companies.length) return { items: [], reports: [], eligible: 0 };
    const lineagesPresent = new Set(records.map((r) => r.provenance.lineage));
    return this.fanOut.run({
      capability: 'companyOfficers',
      label: 'Cross-reference',
      countries,
      only,
      optional: true,
      relevant: (p) => {
        const d = p.descriptor;
        const searched = d.lineages.every((l) => lineagesPresent.has(l)) && records.some((r) => r.provenance.provider === d.id);
        return !!p.officersForCompanies && !searched;
      },
      run: async (p) => {
        const matching = corroborating(await p.officersForCompanies!(companies, { logger: this.deps.logger }), records);
        for (const m of matching) m.hints = { ...m.hints, corroborationOnly: true };
        return { items: matching, notes: [`Cross-referenced ${companies.length} companies: ${matching.length} matching record(s).`] };
      },
    });
  }

  async searchCompanies(input: CompanyQueryInput, opts: { save?: boolean } = {}): Promise<ResultSet> {
    const { q, warnings, requested } = this.normalizeCompanies(input);
    const found = await this.fanOut.run({
      capability: 'searchCompanies',
      countries: q.countries,
      only: input.providers,
      filters: { requested, supported: (d) => d.supportedFilters.companies },
      run: (p) => p.searchCompanies!(q, { logger: this.deps.logger }),
    });
    if (!found.eligible) warnings.push(NO_PROVIDER_WARNING);
    return this.assembler.assemble({
      kind: 'companies',
      query: input,
      officerRecords: [],
      companies: mergeCompanies(found.items),
      providerReports: found.reports,
      warnings,
      options: { save: opts.save, limit: q.limit },
    });
  }

  /** Company profile from every provider that can fetch one, merged with conflicts kept. */
  async getCompany(registrationNumber: string, countries: string[] = ['FR'], only?: string[]): Promise<{ company: Company | null; reports: ProviderReport[]; hiddenOfficers: number }> {
    const found = await this.fanOut.run({
      capability: 'getCompany',
      countries,
      only,
      run: async (p) => {
        const c = await p.getCompany!(registrationNumber, { logger: this.deps.logger });
        return c ? { items: [c] } : { items: [], notes: ['Not found.'] };
      },
    });
    const { companies, hidden } = this.deps.suppression.hideCompanyOfficers(mergeCompanies(found.items));
    return { company: companies[0] ?? null, reports: found.reports, hiddenOfficers: hidden };
  }

  /** All Officer Records of a person from providers that can list appointments. */
  async personAppointments(
    fullName: string,
    opts: { countries?: string[]; providers?: string[]; birthYearMonth?: string } = {},
  ): Promise<{ records: OfficerRecord[]; reports: ProviderReport[] }> {
    const countries = resolveCountries(opts.countries?.length ? opts.countries : this.deps.config.defaults.countries, this.deps.config.geoGroups).codes;
    const variants = searchVariants(fullName, 3);
    const found = await this.fanOut.run<OfficerRecord>({
      capability: 'personAppointments',
      countries,
      only: opts.providers,
      accept: (r) => isLookedUpPerson(r, variants, opts.birthYearMonth),
      run: async (p) => {
        const recs: OfficerRecord[] = [];
        for (const v of variants) recs.push(...(await p.getPersonAppointments!({ fullName: v, birthYearMonth: opts.birthYearMonth }, { logger: this.deps.logger })));
        return { items: [...new Map(recs.map((r) => [r.id, r])).values()] };
      },
    });
    return { records: found.items, reports: found.reports };
  }
}

/** Of the records another provider returned, those naming a person already found at the same company, in a role it knows. */
function corroborating(found: OfficerRecord[], records: OfficerRecord[]): OfficerRecord[] {
  return found.filter((f) => f.roleCategory !== 'other' && records.some((r) => companyKey(r) === companyKey(f) && isSameName(r.fullName, f.fullName)));
}

/** Merges Company records with the same registration number; disagreeing fields become conflicts. */
export function mergeCompanies(list: Company[]): Company[] {
  const byKey = new Map<string, Company[]>();
  for (const c of list) {
    const k = c.registrationNumber ? `${c.country}:${c.registrationNumber}` : `${c.country}:name:${c.name.toLowerCase()}`;
    byKey.set(k, [...(byKey.get(k) ?? []), c]);
  }
  return [...byKey.values()].map((group) => {
    if (group.length === 1) return group[0]!;
    const base = { ...group[0]! };
    const conflicts = [...base.conflicts];
    for (const field of ['name', 'status', 'creationDate'] as const) {
      const vals = group
        .map((c) => ({ value: c[field], provider: c.provenance[0]?.provider ?? '?', sourceUrl: c.provenance[0]?.sourceUrl }))
        .filter((v) => v.value !== undefined && v.value !== 'unknown');
      if (new Set(vals.map((v) => String(v.value).toLowerCase())).size > 1) conflicts.push({ field, values: vals.map((v) => ({ ...v, value: String(v.value) })) });
    }
    for (const c of group.slice(1)) {
      if (base.status === 'unknown') base.status = c.status;
      base.industryCodes = base.industryCodes.length ? base.industryCodes : c.industryCodes;
      base.headquarters ??= c.headquarters;
      base.creationDate ??= c.creationDate;
      base.sizeBand ??= c.sizeBand;
      base.commercialReuseOpposed ||= c.commercialReuseOpposed;
    }
    const officers = new Map<string, Company['officers'][number]>();
    for (const c of group) for (const o of c.officers) officers.set(o.id, o);
    return { ...base, officers: [...officers.values()], provenance: group.flatMap((c) => c.provenance), conflicts };
  });
}

export function assertFound<T>(v: T | null | undefined, what: string): T {
  if (v === null || v === undefined) throw new LookThemUpError('NOT_FOUND', `${what} not found`);
  return v;
}

export { companyKey };
