/** INPI RNE "formalités" documents -> Company and Officer Records. */
import type { Company, CompanyRef, OfficerRecord, Provenance, RoleCategory } from '../../core/domain.js';
import { nowIso, stableId } from '../../core/ids.js';
import { categorizeRoleLabel } from '../../normalization/roles.js';
import { registryOfficer, type RegistryRow } from '../translate.js';

export const PROVIDER_ID = 'inpi';
const PUBLIC_PAGE = 'https://data.inpi.fr/entreprises/';
const LICENSE = 'Licence INPI (RNE)';

interface InpiPouvoir {
  typeDePersonne?: 'INDIVIDU' | 'ENTREPRISE';
  roleEntreprise?: string;
  dateEffet?: string;
  diffusionCommerciale?: boolean;
  individu?: {
    dateEffet?: string;
    diffusionCommerciale?: boolean;
    descriptionPersonne?: { nom?: string; nomUsage?: string; prenoms?: string[]; dateDeNaissance?: string };
  };
  entreprise?: { siren?: string; denomination?: string };
}
interface InpiContent {
  personneMorale?: {
    identite?: { entreprise?: { denomination?: string; dateImmat?: string } };
    composition?: { pouvoirs?: InpiPouvoir[] };
  };
}
/** Company document. The doc nests the content under `formality`; a top-level `content` is also accepted. */
export interface InpiCompany {
  siren: string;
  updatedAt?: string;
  diffusionINSEE?: string;
  diffusionCommerciale?: boolean;
  formality?: { diffusionINSEE?: string; diffusionCommerciale?: boolean; content?: InpiContent };
  content?: InpiContent;
}

/** RNE role code -> role label, from data/inpi-role-codes.yaml. A code missing from it stays unlabelled. */
export type RoleCodes = Record<string, string>;

const isNonDiffusible = (r: InpiCompany): boolean => (r.diffusionINSEE ?? r.formality?.diffusionINSEE) === 'N';
const personneMorale = (r: InpiCompany) => (r.formality?.content ?? r.content)?.personneMorale;
const opposesReuse = (r: InpiCompany): boolean => (r.diffusionCommerciale ?? r.formality?.diffusionCommerciale) === false;

/** The Company of an RNE document, or null when it is non-diffusible and must not be redistributed. */
export function toCompany(r: InpiCompany, roleCodes: RoleCodes): Company | null {
  if (isNonDiffusible(r)) return null;
  const companyOpposed = opposesReuse(r);
  const pm = personneMorale(r);
  const identity = pm?.identite?.entreprise;
  const url = PUBLIC_PAGE + r.siren;
  const name = identity?.denomination ?? r.siren;
  const company: CompanyRef = { name, registrationNumber: r.siren, registrationScheme: 'SIREN', country: 'FR' };
  const provenance: Provenance = { provider: PROVIDER_ID, lineage: 'rne', sourceUrl: url, retrievedAt: nowIso(), license: LICENSE };
  const ctx = { company, provenance, roleCodes, companyOpposed };
  return {
    id: stableId('co', 'FR', r.siren),
    name,
    registrationNumber: r.siren,
    registrationScheme: 'SIREN',
    country: 'FR',
    jurisdiction: 'FR',
    industryCodes: [],
    status: 'unknown',
    creationDate: identity?.dateImmat,
    registryUrl: url,
    commercialReuseOpposed: companyOpposed || undefined,
    officers: (pm?.composition?.pouvoirs ?? []).flatMap((pv) => officersOf(pv, ctx)),
    provenance: [{ ...provenance, providerRecordId: r.siren }],
    conflicts: [],
  };
}

interface PouvoirContext {
  company: CompanyRef;
  provenance: Provenance;
  roleCodes: RoleCodes;
  companyOpposed: boolean;
}

function officersOf(pv: InpiPouvoir, ctx: PouvoirContext): OfficerRecord[] {
  const row = pv.typeDePersonne === 'ENTREPRISE' && pv.entreprise?.denomination ? legalRow(pv, ctx) : naturalRow(pv, ctx);
  return row ? [registryOfficer(row)] : [];
}

/** What every row has: the role as the code table labels it (a code missing from it stays unlabelled), and its start date. */
function rowBase(pv: InpiPouvoir, ctx: PouvoirContext) {
  const code = pv.roleEntreprise ?? '';
  const label = ctx.roleCodes[code];
  const role = label ?? (code ? `RNE role code ${code}` : 'Unspecified');
  const roleCategory: RoleCategory = label ? categorizeRoleLabel(role) : 'other';
  return { company: ctx.company, role, roleCategory, roleKey: code, startDate: pv.dateEffet ?? pv.individu?.dateEffet };
}

function legalRow(pv: InpiPouvoir, ctx: PouvoirContext): RegistryRow {
  const { denomination, siren } = pv.entreprise!;
  return { ...rowBase(pv, ctx), person: { kind: 'legal', name: denomination!, registrationNumber: siren }, provenance: { ...ctx.provenance, providerRecordId: siren } };
}

function naturalRow(pv: InpiPouvoir, ctx: PouvoirContext): RegistryRow | undefined {
  const d = pv.individu?.descriptionPersonne;
  if (!d?.nom) return undefined;
  const opposed = pv.diffusionCommerciale === false || pv.individu?.diffusionCommerciale === false || ctx.companyOpposed;
  return {
    ...rowBase(pv, ctx),
    person: { kind: 'natural', givenNames: (d.prenoms ?? []).join(' '), familyName: d.nom, usageName: d.nomUsage || undefined, birthDate: d.dateDeNaissance },
    commercialReuseOpposed: opposed || undefined,
    provenance: ctx.provenance,
  };
}
