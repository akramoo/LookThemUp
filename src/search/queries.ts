/** Search inputs shared by the CLI, the MCP server and Research Profiles. */
import { z } from 'zod';
import { VerificationStatus } from '../core/domain.js';

const list = z.array(z.string().min(1)).max(50);

export const PeopleQueryInput = z.object({
  name: z.string().min(2).optional().describe('Full name of a person. Arabic script is accepted and transliterated for registry search.'),
  alternativeNames: list.optional().describe('Other known spellings to search as well (sourced spellings only).'),
  roles: list.optional().describe('Professional roles, e.g. CEO, Founder, Managing Director, PDG, Gérant, مؤسس.'),
  title: z.string().optional().describe('Job title; treated like a role term.'),
  company: z.string().optional().describe('Company name.'),
  registrationNumber: z.string().optional().describe('Company registration number (SIREN in France).'),
  countries: list.optional().describe('Countries: ISO codes (FR), names (France, Algérie, السعودية) or groups (maghreb, gcc, mena, or configured geoGroups).'),
  regions: list.optional().describe('Regions, e.g. Île-de-France or INSEE region code 11.'),
  departements: list.optional().describe('French département codes, e.g. 75, 92.'),
  postalCodes: list.optional(),
  cities: list.optional().describe('City names (only some providers support this; use postalCodes in France).'),
  industries: list.optional().describe('Industry terms (software, AI, telecommunications…) or NAF codes like 62.01Z.'),
  keywords: list.optional().describe('Free-text keywords matched against company names.'),
  companyStatus: z.enum(['active', 'ceased', 'any']).optional(),
  currentOnly: z.boolean().optional().describe('Only current appointments (default true).'),
  companySize: z.string().optional().describe('INSEE headcount band code (tranche_effectif_salarie), e.g. 12, 21, 22.'),
  providers: list.optional().describe('Provider ids to use; default: all enabled providers covering the countries.'),
  crossReference: z.boolean().optional().describe('Ask independent sources (e.g. Wikidata) about the companies found, to corroborate appointments (default true).'),
  minimumStatus: VerificationStatus.optional().describe('Leave out people whose best appointment is below this Verification Status.'),
  limit: z.number().int().min(1).max(200).optional(),
  page: z.number().int().min(1).max(100).optional(),
  language: z.enum(['fr', 'en', 'ar']).optional().describe('Language of the request (labels); does not restrict results.'),
});
export type PeopleQueryInput = z.infer<typeof PeopleQueryInput>;

export const CompanyQueryInput = z.object({
  name: z.string().min(2).optional(),
  registrationNumber: z.string().optional(),
  countries: list.optional(),
  regions: list.optional(),
  departements: list.optional(),
  postalCodes: list.optional(),
  cities: list.optional(),
  industries: list.optional(),
  keywords: list.optional(),
  status: z.enum(['active', 'ceased', 'any']).optional(),
  companySize: z.string().optional(),
  providers: list.optional(),
  limit: z.number().int().min(1).max(200).optional(),
  page: z.number().int().min(1).max(100).optional(),
});
export type CompanyQueryInput = z.infer<typeof CompanyQueryInput>;

export const PersonRefFields = z.object({
    resultSetId: z.string().optional().describe('Result Set containing the person (from a previous search).'),
    personId: z.string().optional().describe('Person id within that Result Set.'),
    name: z.string().min(2).optional().describe('Or: the person’s full name, for a fresh lookup.'),
    company: z.string().optional().describe('Company name or SIREN to narrow a fresh lookup.'),
    countries: list.optional(),
    providers: list.optional(),
});
export const PersonRefInput = PersonRefFields.refine((v) => (v.resultSetId && v.personId) || v.name, { message: 'Give resultSetId + personId, or name.' });
export type PersonRefInput = z.infer<typeof PersonRefFields>;
