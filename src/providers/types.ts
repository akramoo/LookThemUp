/**
 * The Provider contract. Every data source is one adapter implementing this interface and
 * describing itself; the orchestrator never needs provider-specific code.
 */
import type { Company, CompanyRef, IntegrationStatus, OfficerRecord, RoleCategory } from '../core/domain.js';
import type { Logger } from '../logging/index.js';
import type { IndustryResolution } from '../normalization/industries.js';

/** Filters the orchestrator can pass. Each provider declares which ones it honours. */
export type PeopleFilter =
  | 'name'
  | 'roles'
  | 'company'
  | 'registrationNumber'
  | 'countries'
  | 'regions'
  | 'departements'
  | 'postalCodes'
  | 'cities'
  | 'industries'
  | 'keywords'
  | 'companyStatus'
  | 'currentOnly'
  | 'companySize';

export type CompanyFilter =
  | 'name'
  | 'registrationNumber'
  | 'countries'
  | 'regions'
  | 'departements'
  | 'postalCodes'
  | 'cities'
  | 'industries'
  | 'keywords'
  | 'status'
  | 'companySize';

export interface ProviderDescriptor {
  id: string;
  name: string;
  website: string;
  docsUrl: string;
  /** Default lineage of this provider's data (individual records may differ, e.g. Sirene vs RNE). */
  lineages: string[];
  /** ISO alpha-2 countries with meaningful coverage. */
  countries: string[];
  auth: { kind: 'none' | 'api_key' | 'login'; envVars: string[]; signupUrl?: string; notes: string };
  capabilities: {
    searchCompanies: boolean;
    getCompany: boolean;
    searchPeople: boolean;
    /** Can list one person's appointments across companies. */
    personAppointments: boolean;
    /** Officer records carry start/end dates. */
    appointmentDates: boolean;
    /** Can list officers for a batch of companies identified by registration number (used to cross-reference). */
    companyOfficers?: boolean;
  };
  supportedFilters: { people: PeopleFilter[]; companies: CompanyFilter[] };
  dataFields: string[];
  rateLimit: { requestsPerSecond: number; concurrency: number; notes: string };
  integrationStatus: IntegrationStatus;
  license: string;
  limitations: string[];
}

/** A query after normalisation, as adapters receive it. */
export interface NormalizedPeopleQuery {
  name?: string;
  nameVariants: string[];
  roleCategories: RoleCategory[];
  company?: string;
  registrationNumber?: string;
  countries: string[];
  regions: string[];
  departements: string[];
  postalCodes: string[];
  cities: string[];
  industries: IndustryResolution[];
  keywords: string[];
  companyStatus: 'active' | 'ceased' | 'any';
  currentOnly: boolean;
  companySize?: string;
  limit: number;
  page: number;
}

export interface NormalizedCompanyQuery {
  name?: string;
  registrationNumber?: string;
  countries: string[];
  regions: string[];
  departements: string[];
  postalCodes: string[];
  cities: string[];
  industries: IndustryResolution[];
  keywords: string[];
  status: 'active' | 'ceased' | 'any';
  companySize?: string;
  limit: number;
  page: number;
}

export interface PersonLookup {
  fullName: string;
  /** Internal only; used to narrow registry lookups and never returned. */
  birthYearMonth?: string;
  companyRegistrationNumber?: string;
}

export interface ProviderContext {
  logger: Logger;
  signal?: AbortSignal;
}

export interface ProviderPage<T> {
  items: T[];
  /** Whether more results exist beyond what was returned. */
  hasMore: boolean;
  total?: number;
  notes: string[];
}

export interface ConnectionCheck {
  ok: boolean;
  status: 'ok' | 'not_configured' | 'auth_failed' | 'access_denied' | 'unreachable' | 'rate_limited' | 'error';
  message: string;
  latencyMs?: number;
  hint?: string;
}

export interface Provider {
  readonly descriptor: ProviderDescriptor;
  /** False when credentials are missing; the orchestrator then skips it with a clear message. */
  isConfigured(): boolean;
  checkConnection(ctx: ProviderContext): Promise<ConnectionCheck>;
  searchCompanies?(q: NormalizedCompanyQuery, ctx: ProviderContext): Promise<ProviderPage<Company>>;
  getCompany?(registrationNumber: string, ctx: ProviderContext): Promise<Company | null>;
  /** Officer Records matching the query (each carries its company). */
  searchPeople?(q: NormalizedPeopleQuery, ctx: ProviderContext): Promise<ProviderPage<OfficerRecord>>;
  /** All Officer Records of one person across companies (professional history). */
  getPersonAppointments?(p: PersonLookup, ctx: ProviderContext): Promise<OfficerRecord[]>;
  /** Officer Records for these companies (by registration number), for cross-referencing other providers' results. */
  officersForCompanies?(companies: CompanyRef[], ctx: ProviderContext): Promise<OfficerRecord[]>;
}

/** Filters that narrow WHO is returned. A provider that cannot apply one of these is not used for discovery. */
export const NARROWING_PEOPLE_FILTERS: PeopleFilter[] = ['company', 'registrationNumber', 'regions', 'departements', 'postalCodes', 'cities', 'industries', 'keywords', 'companySize'];

export function unsupportedFilters<F extends string>(requested: F[], supported: F[]): F[] {
  return requested.filter((f) => !supported.includes(f));
}
