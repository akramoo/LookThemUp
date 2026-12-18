/**
 * Search Filters: each filter is declared once, here. A declaration owns the filter's input
 * schema, how its input is normalised (with the warnings for terms it cannot resolve), whether it
 * narrows who is returned, and the CLI flags that carry it. Everything else is derived from the
 * declarations: the people and company input schemas (queries.ts), the normalised queries, the
 * requested-filter list handed to the fan-out, the narrowing list and the CLI search flags.
 *
 * Adding a filter is one declaration below plus Provider support for it.
 */
import { z } from 'zod';
import type { AppConfig } from '../config/index.js';
import { resolveCountries, resolveFrenchRegion } from '../normalization/geo.js';
import { resolveIndustries } from '../normalization/industries.js';
import { searchVariants } from '../normalization/names.js';
import { resolveRoles } from '../normalization/roles.js';
import type { CompanyFilter, NormalizedCompanyQuery, NormalizedPeopleQuery, PeopleFilter } from '../providers/types.js';

export const list = z.array(z.string().min(1)).max(50);

/** How a CLI flag reads its value. `flag` takes none; `whenSet` is the input value it stands for. */
export interface CliFlag {
  /** Input key the flag fills. */
  input: string;
  flags: string;
  description: string;
  kind?: 'string' | 'list' | 'int' | 'flag';
  choices?: readonly string[];
  /** For `flag`: the input value when the flag is given. Without it the parsed value is passed as is. */
  whenSet?: unknown;
}

export interface FilterContext {
  defaults: AppConfig['defaults'];
  geoGroups: AppConfig['geoGroups'];
}

export type QueryFields = Partial<NormalizedPeopleQuery & NormalizedCompanyQuery>;

interface Normalised {
  fields: QueryFields;
  warnings: string[];
  /** The query asks for this filter, so a Provider that cannot apply it must say so. */
  requested: boolean;
}

export interface SearchFilter<Id extends string = string, S extends z.ZodRawShape = z.ZodRawShape> {
  id: Id;
  inputs: S;
  /**
   * Narrows WHO a people search returns: a Provider that cannot apply it is skipped, not run unfiltered.
   * Company searches keep reporting such a Provider as partial instead of skipping it.
   */
  narrowing: boolean;
  cli: CliFlag[];
  normalise(input: Record<string, unknown>, ctx: FilterContext): Normalised;
}

function declare<Id extends string, S extends z.ZodRawShape>(d: {
  id: Id;
  inputs: S;
  narrowing?: boolean;
  cli?: CliFlag[];
  normalise: (input: z.output<z.ZodObject<S>>, ctx: FilterContext) => Normalised;
}): SearchFilter<Id, S> {
  return { id: d.id, inputs: d.inputs, narrowing: d.narrowing ?? false, cli: d.cli ?? [], normalise: (input, ctx) => d.normalise(input as z.output<z.ZodObject<S>>, ctx) };
}

const result = (fields: QueryFields, requested: boolean, warnings: string[] = []): Normalised => ({ fields, warnings, requested });

/** A filter whose input is passed through as a list of terms. */
function listFilter<Id extends 'departements' | 'postalCodes' | 'cities' | 'keywords'>(id: Id, o: { description: string; cli: CliFlag; narrowing: boolean }): SearchFilter<Id, Record<Id, z.ZodOptional<typeof list>>> {
  return {
    id,
    inputs: { [id]: list.optional().describe(o.description) } as Record<Id, z.ZodOptional<typeof list>>,
    narrowing: o.narrowing,
    cli: [o.cli],
    normalise: (input) => {
      const terms = (input[id] as string[] | undefined) ?? [];
      return result({ [id]: terms }, terms.length > 0);
    },
  };
}

/** A filter whose input is one optional string. */
function textFilter<Id extends 'company' | 'registrationNumber' | 'companySize'>(id: Id, o: { description: string; cli: CliFlag; narrowing: boolean }): SearchFilter<Id, Record<Id, z.ZodOptional<z.ZodString>>> {
  return {
    id,
    inputs: { [id]: z.string().optional().describe(o.description) } as Record<Id, z.ZodOptional<z.ZodString>>,
    narrowing: o.narrowing,
    cli: [o.cli],
    normalise: (input) => result({ [id]: input[id] }, !!input[id]),
  };
}

// ---------- filters shared by people and company searches ----------

const countries = declare({
  id: 'countries',
  inputs: { countries: list.optional().describe('Countries: ISO codes (FR), names (France, Algérie, السعودية) or groups (maghreb, gcc, mena, or configured geoGroups).') },
  cli: [{ input: 'countries', flags: '-c, --country <country>', description: 'country: ISO code, name or group (repeatable, comma-separated)', kind: 'list' }],
  // Countries choose Providers by coverage; they are not a filter a Provider applies.
  normalise: (input, ctx) => {
    const c = resolveCountries(input.countries?.length ? input.countries : ctx.defaults.countries, ctx.geoGroups);
    return result({ countries: c.codes }, false, c.unknown.length ? [`Unknown countries (ignored): ${c.unknown.join(', ')}.`] : []);
  },
});

const regions = declare({
  id: 'regions',
  inputs: { regions: list.optional().describe('Regions, e.g. Île-de-France or INSEE region code 11.') },
  narrowing: true,
  cli: [{ input: 'regions', flags: '--region <region>', description: 'region, e.g. "Île-de-France" (repeatable)', kind: 'list' }],
  normalise: (input) => {
    const codes: string[] = [];
    const warnings: string[] = [];
    for (const r of input.regions ?? []) {
      const code = resolveFrenchRegion(r);
      if (code) codes.push(code);
      else warnings.push(`Unknown region "${r}" (ignored). French regions are supported by name or INSEE code.`);
    }
    return result({ regions: codes }, codes.length > 0, warnings);
  },
});

const departements = listFilter('departements', {
  description: 'French département codes, e.g. 75, 92.',
  cli: { input: 'departements', flags: '--departement <code>', description: 'French département code (repeatable)', kind: 'list' },
  narrowing: true,
});

const postalCodes = listFilter('postalCodes', {
  description: 'Postal codes.',
  cli: { input: 'postalCodes', flags: '--postal-code <code>', description: 'postal code (repeatable)', kind: 'list' },
  narrowing: true,
});

const cities = listFilter('cities', {
  description: 'City names (only some providers support this; use postalCodes in France).',
  cli: { input: 'cities', flags: '--city <city>', description: 'city name (repeatable; limited provider support)', kind: 'list' },
  narrowing: true,
});

const industries = declare({
  id: 'industries',
  inputs: { industries: list.optional().describe('Industry terms (software, AI, telecommunications…) or NAF codes like 62.01Z.') },
  narrowing: true,
  cli: [{ input: 'industries', flags: '-i, --industry <industry>', description: 'industry term or NAF code (repeatable)', kind: 'list' }],
  normalise: (input) => {
    const resolved = resolveIndustries(input.industries);
    const warnings = resolved.flatMap((i) => {
      if (i.unknown) return [`Industry "${i.input}" is not in the alias table; matching it by keyword only (inferred).`];
      if (i.inferred) return [`Industry "${i.input}" has no exact registry code; results are matched by broad codes + keywords and flagged as inferred.`];
      return [];
    });
    return result({ industries: resolved }, resolved.length > 0, warnings);
  },
});

const keywords = listFilter('keywords', {
  description: 'Free-text keywords matched against company names.',
  cli: { input: 'keywords', flags: '-k, --keyword <keyword>', description: 'keyword in company names (repeatable)', kind: 'list' },
  narrowing: true,
});

const registrationNumber = textFilter('registrationNumber', {
  description: 'Company registration number (SIREN in France).',
  cli: { input: 'registrationNumber', flags: '--siren <siren>', description: 'company registration number' },
  narrowing: true,
});

const companySize = textFilter('companySize', {
  description: 'INSEE headcount band code (tranche_effectif_salarie), e.g. 12, 21, 22.',
  cli: { input: 'companySize', flags: '--size <band>', description: 'INSEE headcount band code' },
  narrowing: true,
});

const COMPANY_STATUS = ['active', 'ceased', 'any'] as const;
const statusFlag = (input: string): CliFlag => ({ input, flags: '--status <status>', description: 'company status', choices: COMPANY_STATUS });

// ---------- people-only filters ----------

const peopleName = declare({
  id: 'name',
  inputs: {
    name: z.string().min(2).optional().describe('Full name of a person. Arabic script is accepted and transliterated for registry search.'),
    alternativeNames: list.optional().describe('Other known spellings to search as well (sourced spellings only).'),
  },
  cli: [
    { input: 'name', flags: '-n, --name <name>', description: 'full name (Arabic script accepted)' },
    { input: 'alternativeNames', flags: '--alt-name <name>', description: 'other sourced spelling (repeatable)', kind: 'list' },
  ],
  normalise: (input) => {
    const nameVariants = input.name ? [...new Set([...searchVariants(input.name), ...(input.alternativeNames ?? [])])] : [];
    return result({ name: input.name, nameVariants }, !!input.name);
  },
});

const roles = declare({
  id: 'roles',
  inputs: {
    roles: list.optional().describe('Professional roles, e.g. CEO, Founder, Managing Director, PDG, Gérant, مؤسس.'),
    title: z.string().optional().describe('Job title; treated like a role term.'),
  },
  cli: [
    { input: 'roles', flags: '-r, --role <role>', description: 'role: CEO, Founder, Managing Director, PDG, Gérant… (repeatable)', kind: 'list' },
    { input: 'title', flags: '--title <title>', description: 'job title' },
  ],
  normalise: (input) => {
    const resolved = resolveRoles([...(input.roles ?? []), ...(input.title ? [input.title] : [])]);
    const warnings = resolved.unknown.length ? [`Unknown role terms (ignored): ${resolved.unknown.join(', ')}.`] : [];
    return result({ roleCategories: [...resolved.categories] }, resolved.categories.size > 0, warnings);
  },
});

const company = textFilter('company', {
  description: 'Company name.',
  cli: { input: 'company', flags: '--company <company>', description: 'company name' },
  narrowing: true,
});

const peopleCompanyStatus = declare({
  id: 'companyStatus',
  inputs: { companyStatus: z.enum(COMPANY_STATUS).optional() },
  cli: [statusFlag('companyStatus')],
  normalise: (input) => result({ companyStatus: input.companyStatus ?? 'any' }, !!input.companyStatus && input.companyStatus !== 'any'),
});

const currentOnly = declare({
  id: 'currentOnly',
  inputs: { currentOnly: z.boolean().optional().describe('Only current appointments (default true).') },
  cli: [{ input: 'currentOnly', flags: '--all-appointments', description: 'include past appointments', kind: 'flag', whenSet: false }],
  normalise: (input, ctx) => result({ currentOnly: input.currentOnly ?? ctx.defaults.currentOnly }, false),
});

// ---------- company-only filters ----------

const companyName = declare({
  id: 'name',
  inputs: { name: z.string().min(2).optional() },
  cli: [{ input: 'name', flags: '-n, --name <name>', description: 'company name' }],
  normalise: (input) => result({ name: input.name }, !!input.name),
});

const companyStatus = declare({
  id: 'status',
  inputs: { status: z.enum(COMPANY_STATUS).optional() },
  cli: [statusFlag('status')],
  normalise: (input) => result({ status: input.status ?? 'any' }, !!input.status && input.status !== 'any'),
});

// ---------- the declarations of each search ----------

export const PEOPLE_FILTERS = [
  peopleName, roles, company, registrationNumber, countries, regions, departements, postalCodes, cities, industries, keywords, peopleCompanyStatus, currentOnly, companySize,
] as const satisfies readonly SearchFilter<PeopleFilter>[];

export const COMPANY_FILTERS = [
  companyName, registrationNumber, countries, regions, departements, postalCodes, cities, industries, keywords, companyStatus, companySize,
] as const satisfies readonly SearchFilter<CompanyFilter>[];

type UnionToIntersection<U> = (U extends unknown ? (k: U) => void : never) extends (k: infer I) => void ? I : never;

/** The zod shape of every input the declarations own. */
export type InputShape<F extends readonly SearchFilter<string, z.ZodRawShape>[]> = UnionToIntersection<F[number]['inputs']>;

export function inputShape<const F extends readonly SearchFilter<string, z.ZodRawShape>[]>(filters: F): InputShape<F> {
  return Object.assign({}, ...filters.map((f) => f.inputs)) as InputShape<F>;
}

export function cliFlags(filters: readonly SearchFilter[]): CliFlag[] {
  return filters.flatMap((f) => f.cli);
}

/** Ids of the filters that narrow who is returned. */
export function narrowingFilters<Id extends string>(filters: readonly SearchFilter<Id>[]): Id[] {
  return filters.filter((f) => f.narrowing).map((f) => f.id);
}

/** Normalises an input through every declaration: query fields, warnings, and the filters the query requests. */
export function applyFilters<Id extends string>(filters: readonly SearchFilter<Id>[], input: Record<string, unknown>, ctx: FilterContext): { fields: QueryFields; warnings: string[]; requested: Id[] } {
  const out = { fields: {} as QueryFields, warnings: [] as string[], requested: [] as Id[] };
  for (const f of filters) {
    const n = f.normalise(input, ctx);
    Object.assign(out.fields, n.fields);
    out.warnings.push(...n.warnings);
    if (n.requested) out.requested.push(f.id);
  }
  return out;
}
