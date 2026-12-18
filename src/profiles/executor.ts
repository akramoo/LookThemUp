/**
 * Runs a Research Profile.
 *  - registry_first: one people search with the profile's filters.
 *  - seed_first (ADR-0002, `seed-first.ts`): candidates come from Seed Sources and from the caller (an
 *    agent that found public pages by web search); each candidate is looked up in registries to confirm
 *    the Appointment, and the candidate's page becomes Evidence (Background Claims per ADR-0001).
 */
import type { ResultSet } from '../core/domain.js';
import type { WebFetcher } from '../extraction/web.js';
import type { ResultSetAssembler } from '../search/assembly.js';
import type { Orchestrator } from '../search/orchestrator.js';
import type { PeopleQueryInput } from '../search/queries.js';
import { runSeedFirst, type SeedCandidate } from './seed-first.js';
import { discoveryMode, minimumStatusFor, type ResearchProfile } from './schema.js';

export interface RunOverrides {
  limit?: number;
  page?: number;
  candidates?: SeedCandidate[];
  providers?: string[];
}

export class ProfileExecutor {
  constructor(
    private readonly orchestrator: Orchestrator,
    private readonly assembler: ResultSetAssembler,
    private readonly web: WebFetcher,
  ) {}

  async run(profile: ResearchProfile, o: RunOverrides = {}): Promise<ResultSet> {
    const limit = o.limit ?? profile.limit;
    const query = baseQuery(profile, o, limit);
    if (discoveryMode(profile) === 'seed_first') {
      return runSeedFirst({ profile, candidates: o.candidates ?? [], query, limit, page: o.page ?? 1 }, this.orchestrator, this.assembler, this.web);
    }
    const warnings = o.candidates?.length ? ['Candidates are ignored for registry_first profiles.'] : [];
    return this.orchestrator.searchPeople({ ...query, minimumStatus: minimumStatusFor(profile) }, { profile: profile.name, extraWarnings: warnings });
  }
}

function baseQuery(p: ResearchProfile, o: RunOverrides, limit: number): PeopleQueryInput {
  return {
    roles: p.roles,
    countries: p.geography.countries,
    regions: p.geography.regions,
    departements: p.geography.departements,
    postalCodes: p.geography.postalCodes,
    cities: p.geography.cities,
    industries: p.industries,
    keywords: p.keywords,
    companyStatus: p.companyStatus,
    currentOnly: p.currentOnly,
    providers: o.providers ?? p.providers,
    limit,
    page: o.page,
  };
}
