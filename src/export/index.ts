/** Exports keep provenance: every row carries its sources, lineages, licences and retrieval times. */
import type { Person, ResultSet } from '../core/domain.js';
import type { ProviderDescriptor } from '../providers/types.js';

export function attribution(rs: ResultSet, descriptors: ProviderDescriptor[]): Array<{ provider: string; license: string; website: string }> {
  const used = new Set<string>();
  for (const p of rs.people) for (const a of p.appointments) for (const s of a.sources) used.add(s.provider);
  for (const c of rs.companies) for (const s of c.provenance) used.add(s.provider);
  return descriptors.filter((d) => used.has(d.id)).map((d) => ({ provider: d.id, license: d.license, website: d.website }));
}

export function toJson(rs: ResultSet, descriptors: ProviderDescriptor[]): string {
  return JSON.stringify({ exportedAt: new Date().toISOString(), attribution: attribution(rs, descriptors), ...rs }, null, 2);
}

const PEOPLE_COLUMNS = [
  'person_id',
  'full_name',
  'sourced_names',
  'overall_status',
  'role',
  'role_category',
  'company',
  'registration_number',
  'country',
  'current',
  'start_date',
  'end_date',
  'appointment_status',
  'status_reasons',
  'industry_match',
  'conflicts',
  'sources',
  'lineages',
  'retrieved_at',
  'evidence_urls',
  'background_claim',
  'background_status',
  'background_sources',
  'candidate_matches',
] as const;

function esc(v: unknown): string {
  const s = v === undefined || v === null ? '' : String(v);
  return /[",\n\r;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function personRows(p: Person): string[][] {
  const bg = p.claims.find((c) => c.kind === 'background');
  const common = {
    background_claim: bg?.statement ?? '',
    background_status: bg?.status ?? '',
    background_sources: bg?.evidence.map((e) => `${e.sourceKind}:${e.sourceUrl}`).join(' | ') ?? '',
    candidate_matches: p.candidateMatches.map((c) => `${c.fullName} (${c.reason})`).join(' | '),
  };
  const appts = p.appointments.length ? p.appointments : [undefined];
  return appts.map((a) => {
    const row: Record<(typeof PEOPLE_COLUMNS)[number], unknown> = {
      person_id: p.id,
      full_name: p.fullName,
      sourced_names: p.sourcedNames.join(' | '),
      overall_status: p.overallStatus,
      role: a?.role,
      role_category: a?.roleCategory,
      company: a?.company.name,
      registration_number: a?.company.registrationNumber,
      country: a?.company.country,
      current: a?.current,
      start_date: a?.startDate,
      end_date: a?.endDate,
      appointment_status: a?.verificationStatus,
      status_reasons: a?.statusReasons.join(' '),
      industry_match: a?.industryMatch,
      conflicts: a?.conflicts.map((c) => `${c.field}: ${c.values.map((v) => `${v.value}@${v.provider}`).join(' vs ')}`).join(' | '),
      sources: a?.sources.map((s) => `${s.provider}:${s.sourceUrl ?? ''}`).join(' | '),
      lineages: a ? [...new Set(a.sources.map((s) => s.lineage))].join(' | ') : '',
      retrieved_at: a?.sources.map((s) => s.retrievedAt).sort().at(-1),
      evidence_urls: a?.evidence.map((e) => `${e.outcome}:${e.sourceUrl}`).join(' | '),
      ...common,
    };
    return PEOPLE_COLUMNS.map((c) => esc(row[c]));
  });
}

export function toCsv(rs: ResultSet): string {
  if (rs.kind === 'companies') {
    const cols = ['company_id', 'name', 'registration_number', 'country', 'status', 'naf', 'city', 'postal_code', 'officers', 'sources', 'conflicts'];
    const rows = rs.companies.map((c) =>
      [
        c.id,
        c.name,
        c.registrationNumber,
        c.country,
        c.status,
        c.industryCodes.map((i) => i.code).join(' | '),
        c.headquarters?.city,
        c.headquarters?.postalCode,
        c.officers.map((o) => `${o.fullName} (${o.role})`).join(' | '),
        c.provenance.map((s) => `${s.provider}:${s.sourceUrl ?? ''}`).join(' | '),
        c.conflicts.map((x) => x.field).join(' | '),
      ].map(esc),
    );
    return [cols.join(','), ...rows.map((r) => r.join(','))].join('\n') + '\n';
  }
  return [PEOPLE_COLUMNS.join(','), ...rs.people.flatMap(personRows).map((r) => r.join(','))].join('\n') + '\n';
}
