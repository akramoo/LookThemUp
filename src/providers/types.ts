/**
 * The Provider contract. Every data source is one adapter implementing this interface and
 * describing itself; the orchestrator never needs provider-specific code.
 */
import type { Company, CompanyRef, IntegrationStatus, OfficerRecord, RoleCategory } from '../core/domain.js';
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
  checkConnection(): Promise<ConnectionCheck>;
  searchCompanies?(q: NormalizedCompanyQuery): Promise<ProviderPage<Company>>;
  getCompany?(registrationNumber: string): Promise<Company | null>;
  /** Officer Records matching the query (each carries its company). */
  searchPeople?(q: NormalizedPeopleQuery): Promise<ProviderPage<OfficerRecord>>;
  /** All Officer Records of one person across companies (professional history). */
  getPersonAppointments?(p: PersonLookup): Promise<OfficerRecord[]>;
  /** Officer Records for these companies (by registration number), for cross-referencing other providers' results. */
  officersForCompanies?(companies: CompanyRef[]): Promise<OfficerRecord[]>;
}

/** The operations a Provider may implement: its optional methods. Whether it can do one is whether it has the method. */
export type ProviderOperation = { [K in keyof Provider]-?: undefined extends Provider[K] ? K : never }[keyof Provider];

/** Lists every operation. The type makes a new optional method on `Provider` a compile error until it is listed here. */
const OPERATIONS: Record<ProviderOperation, true> = { searchCompanies: true, getCompany: true, searchPeople: true, getPersonAppointments: true, officersForCompanies: true };

/** Whether the Provider implements an operation. The single answer, for selection and for coverage reports alike. */
export function supports(p: Provider, op: ProviderOperation): boolean {
  return typeof p[op] === 'function';
}

export function capabilitiesOf(p: Provider): Record<ProviderOperation, boolean> {
  return Object.fromEntries(Object.keys(OPERATIONS).map((op) => [op, supports(p, op as ProviderOperation)])) as Record<ProviderOperation, boolean>;
}

export function unsupportedFilters<F extends string>(requested: F[], supported: F[]): F[] {
  return requested.filter((f) => !supported.includes(f));
}
