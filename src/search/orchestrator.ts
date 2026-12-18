/**
 * Search orchestration: picks providers by coverage and capability, reports unsupported filters,
 * isolates provider failures (one failing provider never sinks the search), aggregates and
 * clusters results, applies the Suppression List, and returns a Result Set.
 */
import type { Claim, Company, Evidence, OfficerRecord, Person, ProviderReport, ResultSet, VerificationStatus } from '../core/domain.js';
import { LookThemUpError, toStructuredError } from '../core/errors.js';
import { nowIso, randomId } from '../core/ids.js';
import type { AppConfig } from '../config/index.js';
import type { Logger } from '../logging/index.js';
import { resolveCountries, resolveFrenchRegion } from '../normalization/geo.js';
import { resolveIndustries } from '../normalization/industries.js';
import { nameKey, sameName, searchVariants } from '../normalization/names.js';
import { resolveRoles } from '../normalization/roles.js';
import type { Storage } from '../storage/db.js';
import { SuppressionList } from '../suppression/index.js';
import { clusterPeople, companyKey } from '../verification/clustering.js';
import { meetsStatus } from '../verification/status.js';
import type { CompanyFilter, NormalizedCompanyQuery, NormalizedPeopleQuery, PeopleFilter, Provider } from '../providers/types.js';
import { NARROWING_PEOPLE_FILTERS, unsupportedFilters } from '../providers/types.js';
import type { CompanyQueryInput, PeopleQueryInput } from './queries.js';

export interface OrchestratorDeps {
  config: AppConfig;
  providers: Provider[];
  storage: Storage;
  suppression: SuppressionList;
  logger: Logger;
}

export class Orchestrator {
  constructor(private readonly deps: OrchestratorDeps) {}

  get providers(): Provider[] {
    return this.deps.providers;
  }

  // ---------- normalisation ----------

  normalizePeople(input: PeopleQueryInput): { q: NormalizedPeopleQuery; warnings: string[]; requested: PeopleFilter[] } {
    const warnings: string[] = [];
    const d = this.deps.config.defaults;
    const geo = this.geo(input, warnings);
    const roles = resolveRoles([...(input.roles ?? []), ...(input.title ? [input.title] : [])]);
    if (roles.unknown.length) warnings.push(`Unknown role terms (ignored): ${roles.unknown.join(', ')}.`);
    const industries = resolveIndustries(input.industries);
    for (const i of industries) {
      if (i.unknown) warnings.push(`Industry "${i.input}" is not in the alias table; matching it by keyword only (inferred).`);
      else if (i.inferred) warnings.push(`Industry "${i.input}" has no exact registry code; results are matched by broad codes + keywords and flagged as inferred.`);
    }
    const nameVariants = input.name ? [...new Set([...searchVariants(input.name), ...(input.alternativeNames ?? [])])] : [];
    const q: NormalizedPeopleQuery = {
      name: input.name,
      nameVariants,
      roleCategories: [...roles.categories],
      company: input.company,
      registrationNumber: input.registrationNumber,
      ...geo,
      industries,
      keywords: input.keywords ?? [],
      companyStatus: input.companyStatus ?? 'any',
      currentOnly: input.currentOnly ?? d.currentOnly,
      companySize: input.companySize,
      limit: input.limit ?? d.limit,
      page: input.page ?? 1,
    };
    const requested: PeopleFilter[] = [];
    if (input.name) requested.push('name');
    if (q.roleCategories.length) requested.push('roles');
    if (input.company) requested.push('company');
    if (input.registrationNumber) requested.push('registrationNumber');
    if (q.regions.length) requested.push('regions');
    if (q.departements.length) requested.push('departements');
    if (q.postalCodes.length) requested.push('postalCodes');
    if (q.cities.length) requested.push('cities');
    if (industries.length) requested.push('industries');
    if (q.keywords.length) requested.push('keywords');
    if (input.companyStatus && input.companyStatus !== 'any') requested.push('companyStatus');
    if (input.companySize) requested.push('companySize');
    return { q, warnings, requested };
  }

  normalizeCompanies(input: CompanyQueryInput): { q: NormalizedCompanyQuery; warnings: string[]; requested: CompanyFilter[] } {
    const warnings: string[] = [];
    const geo = this.geo(input, warnings);
    const industries = resolveIndustries(input.industries);
    for (const i of industries) if (i.unknown) warnings.push(`Industry "${i.input}" is not in the alias table; matching it by keyword only (inferred).`);
    const q: NormalizedCompanyQuery = {
      name: input.name,
      registrationNumber: input.registrationNumber,
      ...geo,
      industries,
      keywords: input.keywords ?? [],
      status: input.status ?? 'any',
      companySize: input.companySize,
      limit: input.limit ?? this.deps.config.defaults.limit,
      page: input.page ?? 1,
    };
    const requested: CompanyFilter[] = [];
    if (input.name) requested.push('name');
    if (input.registrationNumber) requested.push('registrationNumber');
    if (q.regions.length) requested.push('regions');
    if (q.departements.length) requested.push('departements');
    if (q.postalCodes.length) requested.push('postalCodes');
    if (q.cities.length) requested.push('cities');
    if (industries.length) requested.push('industries');
    if (q.keywords.length) requested.push('keywords');
    if (input.status && input.status !== 'any') requested.push('status');
    if (input.companySize) requested.push('companySize');
    return { q, warnings, requested };
  }

  private geo(input: { countries?: string[]; regions?: string[]; departements?: string[]; postalCodes?: string[]; cities?: string[] }, warnings: string[]) {
    const c = resolveCountries(input.countries?.length ? input.countries : this.deps.config.defaults.countries, this.deps.config.geoGroups);
    if (c.unknown.length) warnings.push(`Unknown countries (ignored): ${c.unknown.join(', ')}.`);
    const regions: string[] = [];
    for (const r of input.regions ?? []) {
      const code = resolveFrenchRegion(r);
      if (code) regions.push(code);
      else warnings.push(`Unknown region "${r}" (ignored). French regions are supported by name or INSEE code.`);
    }
    return { countries: c.codes, regions, departements: input.departements ?? [], postalCodes: input.postalCodes ?? [], cities: input.cities ?? [] };
  }

  // ---------- provider selection ----------

  select(
    capability: 'searchPeople' | 'searchCompanies' | 'getCompany' | 'personAppointments',
    countries: string[],
    only?: string[],
  ): { chosen: Provider[]; reports: ProviderReport[] } {
    const reports: ProviderReport[] = [];
    const chosen: Provider[] = [];
    const known = new Set(this.deps.providers.map((p) => p.descriptor.id));
    for (const id of only ?? []) {
      if (!known.has(id)) reports.push(skipped(id, `Unknown provider "${id}". Run list_providers.`));
    }
    for (const p of this.deps.providers) {
      const d = p.descriptor;
      if (only?.length && !only.includes(d.id)) continue;
      const settings = this.deps.config.providers[d.id];
      if (settings && settings.enabled === false) {
        if (only?.includes(d.id)) reports.push(skipped(d.id, 'Disabled in config.', 'PROVIDER_DISABLED'));
        continue;
      }
      if (!d.capabilities[capability]) {
        if (only?.includes(d.id)) reports.push(skipped(d.id, `Does not support ${capability}.`, 'UNSUPPORTED'));
        continue;
      }
      if (countries.length && !d.countries.includes('*') && !countries.some((c) => d.countries.includes(c))) {
        reports.push(skipped(d.id, `No coverage for ${countries.join(', ')} (covers ${d.countries.join(', ')}).`, 'UNSUPPORTED'));
        continue;
      }
      if (!p.isConfigured()) {
        reports.push(skipped(d.id, `Not configured: set ${d.auth.envVars.join(' and ')}. ${d.auth.notes}`, 'CONFIG_MISSING'));
        continue;
      }
      chosen.push(p);
    }
    return { chosen, reports };
  }

  // ---------- searches ----------

  async searchPeople(input: PeopleQueryInput, opts: { save?: boolean; profile?: string; extraWarnings?: string[] } = {}): Promise<ResultSet> {
    const c = await this.collectPeople(input);
    return this.finish('people', input, c.records, [], c.reports, [...c.warnings, ...(opts.extraWarnings ?? [])], {
      minimumStatus: input.minimumStatus,
      save: opts.save,
      profile: opts.profile,
      limit: c.limit,
    });
  }

  /** Runs a people query on every eligible provider and returns the raw Officer Records. */
  async collectPeople(input: PeopleQueryInput): Promise<{ records: OfficerRecord[]; reports: ProviderReport[]; warnings: string[]; limit: number }> {
    const { q, warnings, requested } = this.normalizePeople(input);
    const { chosen, reports } = this.select('searchPeople', q.countries, input.providers);
    if (!chosen.length) warnings.push('No provider could run this search. See providerReports for why.');

    const records: OfficerRecord[] = [];
    await Promise.all(
      chosen.map(async (p) => {
        const started = Date.now();
        const unsupported = unsupportedFilters(requested, p.descriptor.supportedFilters.people);
        const narrowingMissing = unsupported.filter((f) => NARROWING_PEOPLE_FILTERS.includes(f));
        if (narrowingMissing.length) {
          reports.push({
            ...skipped(p.descriptor.id, `Cannot apply ${narrowingMissing.join(', ')}; skipped for discovery so its results are not mistaken for filtered ones.`, 'UNSUPPORTED'),
            unsupportedFilters: unsupported,
          });
          return;
        }
        try {
          const page = await p.searchPeople!(q, { logger: this.deps.logger });
          records.push(...page.items);
          reports.push({
            provider: p.descriptor.id,
            status: unsupported.length ? 'partial' : 'ok',
            resultCount: page.items.length,
            unsupportedFilters: unsupported,
            notes: [...page.notes, ...(unsupported.length ? [`Ignored filters: ${unsupported.join(', ')}.`] : []), ...(page.hasMore ? ['More results available (next page).'] : [])],
            durationMs: Date.now() - started,
          });
        } catch (err) {
          this.deps.logger.warn({ provider: p.descriptor.id, err: (err as Error).message }, 'provider failed');
          reports.push({ provider: p.descriptor.id, status: 'failed', resultCount: 0, unsupportedFilters: unsupported, notes: [], error: toStructuredError(err, p.descriptor.id), durationMs: Date.now() - started });
        }
      }),
    );
    if (input.crossReference !== false) await this.crossReference(records, reports, input.providers);
    return { records, reports, warnings, limit: q.limit };
  }

  /**
   * Asks providers of other lineages about the companies already found, and keeps only records
   * naming the same person at the same company. They corroborate; they never add new people.
   */
  async crossReference(records: OfficerRecord[], reports: ProviderReport[], only?: string[]): Promise<void> {
    const companies = [...new Map(records.map((r) => [companyKey(r), r.company])).values()];
    if (!companies.length) return;
    const lineagesPresent = new Set(records.map((r) => r.provenance.lineage));
    for (const p of this.deps.providers) {
      const d = p.descriptor;
      if (!d.capabilities.companyOfficers || !p.officersForCompanies || !p.isConfigured()) continue;
      if (only?.length && !only.includes(d.id)) continue;
      if (this.deps.config.providers[d.id]?.enabled === false) continue;
      if (d.lineages.every((l) => lineagesPresent.has(l)) && records.some((r) => r.provenance.provider === d.id)) continue;
      const started = Date.now();
      try {
        const found = await p.officersForCompanies(companies, { logger: this.deps.logger });
        const matching = found.filter((f) => records.some((r) => companyKey(r) === companyKey(f) && (sameName(r.fullName, f.fullName) || nameKey(r.fullName) === nameKey(f.fullName))));
        for (const m of matching) m.hints = { ...m.hints, corroborationOnly: true };
        records.push(...matching);
        const existing = reports.find((r) => r.provider === d.id);
        const note = `Cross-referenced ${companies.length} companies: ${matching.length} matching record(s).`;
        if (existing) existing.notes.push(note);
        else reports.push({ provider: d.id, status: 'ok', resultCount: matching.length, unsupportedFilters: [], notes: [note], durationMs: Date.now() - started });
      } catch (err) {
        reports.push({ provider: d.id, status: 'failed', resultCount: 0, unsupportedFilters: [], notes: ['Cross-reference failed.'], error: toStructuredError(err, d.id), durationMs: Date.now() - started });
      }
    }
  }

  async searchCompanies(input: CompanyQueryInput, opts: { save?: boolean } = {}): Promise<ResultSet> {
    const { q, warnings, requested } = this.normalizeCompanies(input);
    const { chosen, reports } = this.select('searchCompanies', q.countries, input.providers);
    if (!chosen.length) warnings.push('No provider could run this search. See providerReports for why.');
    const companies: Company[] = [];
    await Promise.all(
      chosen.map(async (p) => {
        const started = Date.now();
        const unsupported = unsupportedFilters(requested, p.descriptor.supportedFilters.companies);
        try {
          const page = await p.searchCompanies!(q, { logger: this.deps.logger });
          companies.push(...page.items);
          reports.push({
            provider: p.descriptor.id,
            status: unsupported.length ? 'partial' : 'ok',
            resultCount: page.items.length,
            unsupportedFilters: unsupported,
            notes: [...page.notes, ...(unsupported.length ? [`Ignored filters: ${unsupported.join(', ')}.`] : []), ...(page.hasMore ? ['More results available (next page).'] : [])],
            durationMs: Date.now() - started,
          });
        } catch (err) {
          reports.push({ provider: p.descriptor.id, status: 'failed', resultCount: 0, unsupportedFilters: unsupported, notes: [], error: toStructuredError(err, p.descriptor.id), durationMs: Date.now() - started });
        }
      }),
    );
    return this.finish('companies', input, [], mergeCompanies(companies), reports, warnings, { save: opts.save, limit: q.limit });
  }

  /** Company profile from every provider that can fetch one, merged with conflicts kept. */
  async getCompany(registrationNumber: string, countries: string[] = ['FR'], only?: string[]): Promise<{ company: Company | null; reports: ProviderReport[]; hiddenOfficers: number }> {
    const { chosen, reports } = this.select('getCompany', countries, only);
    const found: Company[] = [];
    await Promise.all(
      chosen.map(async (p) => {
        const started = Date.now();
        try {
          const c = await p.getCompany!(registrationNumber, { logger: this.deps.logger });
          if (c) found.push(c);
          reports.push({ provider: p.descriptor.id, status: 'ok', resultCount: c ? 1 : 0, unsupportedFilters: [], notes: c ? [] : ['Not found.'], durationMs: Date.now() - started });
        } catch (err) {
          reports.push({ provider: p.descriptor.id, status: 'failed', resultCount: 0, unsupportedFilters: [], notes: [], error: toStructuredError(err, p.descriptor.id), durationMs: Date.now() - started });
        }
      }),
    );
    const { companies, hidden } = this.deps.suppression.hideCompanyOfficers(mergeCompanies(found));
    return { company: companies[0] ?? null, reports, hiddenOfficers: hidden };
  }

  /** All Officer Records of a person from providers that can list appointments. */
  async personAppointments(
    fullName: string,
    opts: { countries?: string[]; providers?: string[]; birthYearMonth?: string } = {},
  ): Promise<{ records: OfficerRecord[]; reports: ProviderReport[] }> {
    const countries = resolveCountries(opts.countries?.length ? opts.countries : this.deps.config.defaults.countries, this.deps.config.geoGroups).codes;
    const { chosen, reports } = this.select('personAppointments', countries, opts.providers);
    const records: OfficerRecord[] = [];
    await Promise.all(
      chosen.map(async (p) => {
        const started = Date.now();
        try {
          const recs: OfficerRecord[] = [];
          for (const v of searchVariants(fullName, 3)) recs.push(...(await p.getPersonAppointments!({ fullName: v, birthYearMonth: opts.birthYearMonth }, { logger: this.deps.logger })));
          const uniq = [...new Map(recs.map((r) => [r.id, r])).values()];
          records.push(...uniq);
          reports.push({ provider: p.descriptor.id, status: 'ok', resultCount: uniq.length, unsupportedFilters: [], notes: [], durationMs: Date.now() - started });
        } catch (err) {
          reports.push({ provider: p.descriptor.id, status: 'failed', resultCount: 0, unsupportedFilters: [], notes: [], error: toStructuredError(err, p.descriptor.id), durationMs: Date.now() - started });
        }
      }),
    );
    return { records, reports };
  }

  /** Clusters records into People, applies suppression and the status filter, stores the Result Set. */
  finish(
    kind: ResultSet['kind'],
    query: object,
    records: OfficerRecord[],
    companies: Company[],
    reports: ProviderReport[],
    warnings: string[],
    o: {
      minimumStatus?: VerificationStatus;
      save?: boolean;
      profile?: string;
      limit?: number;
      evidenceByAppointment?: Map<string, Evidence[]>;
      claimsFor?: (person: Person) => Claim[];
      keep?: (person: Person) => boolean;
    },
  ): ResultSet {
    const { kept, hidden: hiddenRecords } = this.deps.suppression.hideRecords(records);
    const { companies: shownCompanies, hidden: hiddenOfficers } = this.deps.suppression.hideCompanyOfficers(companies);
    const suppressedCount = hiddenRecords + hiddenOfficers;

    let people = clusterPeople(kept, { freshnessDays: this.deps.config.verification.freshnessDays, evidenceByAppointment: o.evidenceByAppointment });
    if (o.claimsFor) for (const p of people) p.claims = o.claimsFor(p);
    let excluded = 0;
    if (o.keep) {
      const before = people.length;
      people = people.filter(o.keep);
      excluded += before - people.length;
    }
    if (o.minimumStatus) {
      const before = people.length;
      people = people.filter((p) => meetsStatus(p.overallStatus, o.minimumStatus!));
      excluded += before - people.length;
    }
    people.sort((a, b) => statusOrder(b.overallStatus) - statusOrder(a.overallStatus) || a.fullName.localeCompare(b.fullName));
    if (o.limit && people.length > o.limit) {
      warnings.push(`Showing ${o.limit} of ${people.length} people; use page or limit for more.`);
      people = people.slice(0, o.limit);
    }
    if (suppressedCount) warnings.push(SuppressionList.warning(suppressedCount));
    if (records.some((r) => r.commercialReuseOpposed)) {
      warnings.push('Some companies/officers are flagged as opposed to commercial reuse of their data (prospecting). Do not use those records for commercial outreach.');
    }

    const createdAt = nowIso();
    const rs: ResultSet = {
      id: randomId('rs'),
      kind,
      createdAt,
      expiresAt: new Date(Date.now() + this.deps.config.retention.resultSetDays * 86_400_000).toISOString(),
      query: stripHints(query) as Record<string, unknown>,
      profile: o.profile,
      people,
      companies: stripHints(shownCompanies),
      providerReports: reports.sort((a, b) => a.provider.localeCompare(b.provider)),
      warnings: [...new Set(warnings)],
      excludedCount: excluded,
    };
    if (o.save !== false) this.deps.storage.saveResultSet(rs);
    return rs;
  }
}

function statusOrder(s: VerificationStatus): number {
  return { corroborated: 3, confirmed: 2, partially_verified: 1, unverified: 0 }[s];
}

function skipped(provider: string, message: string, code = 'UNSUPPORTED'): ProviderReport {
  return { provider, status: 'skipped', resultCount: 0, unsupportedFilters: [], notes: [message], error: { code, message }, durationMs: 0 };
}

function stripHints<T>(v: T): T {
  return JSON.parse(JSON.stringify(v, (k, val) => (k === 'hints' ? undefined : val)));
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
