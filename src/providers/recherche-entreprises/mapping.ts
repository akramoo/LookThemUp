/** API Recherche d'entreprises results -> Company and Officer Records. */
import type { Company, CompanyRef, OfficerRecord, Provenance } from '../../core/domain.js';
import { nowIso, stableId } from '../../core/ids.js';
import { categorizeRoleLabel } from '../../normalization/roles.js';
import { registryOfficer, type RegistryRow } from '../translate.js';
import { PROVIDER_ID, PUBLIC_PAGE, type ReDirigeant, type ReResult } from './api.js';

const LICENSE = 'Licence Ouverte 2.0';

function nameOf(r: ReResult): string {
  return r.nom_complet ?? r.nom_raison_sociale ?? r.siren;
}

function statusOf(r: ReResult): Company['status'] {
  if (r.etat_administratif === 'A') return 'active';
  return r.etat_administratif === 'C' ? 'ceased' : 'unknown';
}

function headquartersOf(siege: ReResult['siege']): Company['headquarters'] {
  if (!siege) return undefined;
  return { city: siege.libelle_commune ?? undefined, postalCode: siege.code_postal ?? undefined, region: siege.region ?? undefined, departement: siege.departement ?? undefined };
}

export function toCompany(r: ReResult, industryInferred: boolean): Company {
  const url = PUBLIC_PAGE + r.siren;
  const naf = r.activite_principale;
  return {
    id: stableId('co', 'FR', r.siren),
    name: nameOf(r),
    registrationNumber: r.siren,
    registrationScheme: 'SIREN',
    country: 'FR',
    jurisdiction: 'FR',
    industryCodes: naf ? [{ scheme: 'NAF', code: naf, label: industryInferred ? 'industry inferred by keyword' : undefined }] : [],
    status: statusOf(r),
    creationDate: r.date_creation ?? undefined,
    headquarters: headquartersOf(r.siege),
    registryUrl: url,
    sizeBand: r.tranche_effectif_salarie ?? undefined,
    commercialReuseOpposed: r.opposition_diffusion_commerciale ?? undefined,
    officers: toOfficers(r),
    provenance: [{ provider: PROVIDER_ID, lineage: 'sirene', sourceUrl: url, retrievedAt: nowIso(), providerRecordId: r.siren, license: LICENSE }],
    conflicts: [],
  };
}

/** The officers a company lists. Officers who opposed publication ([PROTÉGÉ]) are left out. */
export function toOfficers(r: ReResult): OfficerRecord[] {
  const company: CompanyRef = { name: nameOf(r), registrationNumber: r.siren, registrationScheme: 'SIREN', country: 'FR', industryCode: r.activite_principale ?? undefined };
  const provenance = { provider: PROVIDER_ID, lineage: 'rne', sourceUrl: PUBLIC_PAGE + r.siren, retrievedAt: nowIso() };
  return (r.dirigeants ?? []).flatMap((d) => {
    const row = d.type_dirigeant === 'personne morale' ? legalRow(d, company, provenance) : naturalRow(d, r, company, provenance);
    return row ? [registryOfficer(row)] : [];
  });
}

function rowBase(d: ReDirigeant, company: CompanyRef) {
  const role = d.qualite ?? 'Unspecified';
  return { company, role, roleCategory: categorizeRoleLabel(role), roleKey: role };
}

function legalRow(d: ReDirigeant, company: CompanyRef, provenance: Provenance): RegistryRow | undefined {
  if (!d.denomination) return undefined;
  return { ...rowBase(d, company), person: { kind: 'legal', name: d.denomination, registrationNumber: d.siren }, provenance: { ...provenance, providerRecordId: d.siren, license: LICENSE } };
}

function naturalRow(d: ReDirigeant, r: ReResult, company: CompanyRef, provenance: Provenance): RegistryRow | undefined {
  const nom = d.nom?.trim();
  const prenoms = d.prenoms?.trim() ?? '';
  if (!nom || /prot[ée]g[ée]/i.test(`${nom} ${prenoms}`)) return undefined;
  return {
    ...rowBase(d, company),
    person: { kind: 'natural', givenNames: prenoms, familyName: nom, birthDate: d.date_de_naissance ?? undefined },
    commercialReuseOpposed: r.opposition_diffusion_commerciale ?? undefined,
    provenance: { ...provenance, license: `${LICENSE} (RNE data)` },
  };
}
