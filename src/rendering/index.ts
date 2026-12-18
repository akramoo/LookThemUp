/** Text rendering: how People, Result Sets, companies, Provider Reports and verification results read in a terminal. */
import type { LookThemUp } from '../app/lookthemup.js';
import type { Appointment, Claim, Company, FieldConflict, Person, ProviderReport, ResultSet } from '../core/domain.js';

type Resolved<M extends (...args: never[]) => unknown> = Awaited<ReturnType<M>>;
type PersonProfile = Resolved<LookThemUp['getPersonProfile']>;
type CompanyProfile = Resolved<LookThemUp['getCompanyProfile']>;
type Verification = Resolved<LookThemUp['verifyPerson']>;
type ProviderListing = Resolved<LookThemUp['listProviders']>;
type ProviderStatuses = Resolved<LookThemUp['checkProviderStatus']>;
type Coverage = Resolved<LookThemUp['getCountryCoverage']>;
type ProfileListing = Resolved<LookThemUp['listProfiles']>;
type StoredResultSets = Resolved<LookThemUp['listResultSets']>;

const bullets = (items: string[]) => (items.length ? `! ${items.join('\n! ')}` : '');
const conflictText = (c: FieldConflict) => `conflict on ${c.field}: ${c.values.map((v) => `${v.value} (${v.provider})`).join(' vs ')}`;
const registration = (c: { registrationNumber?: string }) => (c.registrationNumber ? ` (${c.registrationNumber})` : '');

function appointmentLines(a: Appointment): string[] {
  const dates = [a.startDate && `from ${a.startDate}`, a.endDate && `to ${a.endDate}`].filter(Boolean).join(' ');
  const lines = [`  • ${a.role} @ ${a.company.name}${registration(a.company)}${dates ? ` ${dates}` : ''} — ${a.verificationStatus}`, `      ${a.statusReasons.join(' ')}`];
  for (const s of a.sources) lines.push(`      source: ${s.provider} ${s.sourceUrl ?? ''} (${s.retrievedAt.slice(0, 10)})`);
  for (const c of a.conflicts) lines.push(`      ! ${conflictText(c)}`);
  for (const e of a.evidence) lines.push(`      evidence: ${e.outcome} ${e.sourceUrl}`);
  if (a.industryMatch && a.industryMatch !== 'not_checked') lines.push(`      industry match: ${a.industryMatch}`);
  return lines;
}

function claimLines(c: Claim): string[] {
  const lines = [`  ◦ ${c.statement}: ${c.status} — ${c.statusReason}`];
  for (const e of c.evidence) lines.push(`      ${e.sourceKind} ${e.sourceUrl}${e.snippet ? `\n        “${e.snippet.slice(0, 200)}”` : ''}`);
  return lines;
}

export function renderPerson(p: Person): string {
  const lines = [`${p.fullName}  [${p.overallStatus}]  id=${p.id}`];
  if (p.sourcedNames.length > 1) lines.push(`  spellings: ${p.sourcedNames.join(' | ')}`);
  lines.push(...p.appointments.flatMap(appointmentLines), ...p.claims.flatMap(claimLines));
  for (const m of p.candidateMatches) lines.push(`  ? possibly same as ${m.fullName} (${m.personId}): ${m.reason}`);
  return lines.join('\n') + '\n';
}

function reportLine(r: ProviderReport): string {
  const ignored = r.unsupportedFilters.length ? ` ignored: ${r.unsupportedFilters.join(', ')}` : '';
  const error = r.error && r.status !== 'skipped' ? ` — ${r.error.code}: ${r.error.message}${r.error.hint ? ` (${r.error.hint})` : ''}` : '';
  const notes = r.notes.length ? `\n    ${r.notes.join('\n    ')}` : '';
  return `  ${r.provider}: ${r.status} (${r.resultCount})${ignored}${error}${notes}`;
}

export function renderReports(reports: ProviderReport[]): string {
  return 'Providers:\n' + reports.map(reportLine).join('\n') + '\n';
}

function companyLine(c: Company): string {
  const naf = c.industryCodes.map((i) => i.code).join(',') || '—';
  const officers = c.officers.map((o) => `${o.fullName} (${o.role})`).join('; ') || 'no officers listed';
  return `${c.name} (${c.registrationNumber ?? '—'}) ${c.status} NAF ${naf} ${c.headquarters?.city ?? ''}\n  ${officers}\n  ${c.registryUrl ?? ''}`;
}

export function renderResultSet(rs: ResultSet): string {
  const parts: string[] = [];
  if (rs.people.length) parts.push(rs.people.map(renderPerson).join('\n'));
  parts.push(...rs.companies.map(companyLine));
  if (!rs.people.length && !rs.companies.length) parts.push('No results.');
  if (rs.warnings.length) parts.push(bullets(rs.warnings));
  if (rs.excludedCount) parts.push(`(${rs.excludedCount} found but left out by the verification/industry requirements)`);
  parts.push(renderReports(rs.providerReports) + `Result Set: ${rs.id} (export: lookthemup results export ${rs.id} -f csv)`);
  return parts.join('\n\n') + '\n';
}

export function renderPersonProfile(r: PersonProfile): string {
  const warnings = r.warnings.length ? `${bullets(r.warnings)}\n\n` : '';
  return warnings + r.people.map(renderPerson).join('\n') + (r.resultSetId ? `\nResult Set: ${r.resultSetId}\n` : '');
}

export function renderCompanyProfile(r: CompanyProfile): string {
  const c = r.company;
  if (!c) return `Not found.\n${renderReports(r.providerReports)}`;
  const hq = [c.headquarters?.postalCode, c.headquarters?.city].filter(Boolean).join(' ') || '—';
  const lines = [
    `${c.name} (${c.registrationScheme ?? ''} ${c.registrationNumber ?? ''}) — ${c.status}`,
    `  NAF: ${c.industryCodes.map((i) => i.code).join(', ') || '—'}  HQ: ${hq}`,
    `  Registry: ${c.registryUrl ?? '—'}`,
    ...c.officers.map((o) => `  - ${o.fullName}: ${o.role}${o.startDate ? ` since ${o.startDate}` : ''} [${o.provenance.provider}]`),
    ...c.conflicts.map((x) => `  ! ${conflictText(x)}`),
  ];
  return lines.join('\n') + '\n' + renderReports(r.providerReports);
}

export function renderVerification(r: Verification): string {
  if (r.status === 'ambiguous') {
    const candidates = r.candidates.map((c) => `  ${c.personId}  ${c.fullName}: ${c.appointments.join('; ')}`).join('\n');
    return `Several people match:\n${candidates}\nRe-run with --result-set ${r.resultSetId} --person <id>.\n`;
  }
  const warnings = r.warnings.length ? `${bullets(r.warnings)}\n` : '';
  const others = r.otherAppointments.map((x) => `  - ${x.fullName}: ${x.role} @ ${x.company} [${x.provider}]`);
  return renderPerson(r.person) + warnings + (others.length ? `Not linked (same/similar name elsewhere):\n${others.join('\n')}\n` : '');
}

export function renderProviderList(list: ProviderListing): string {
  const entry = (p: ProviderListing[number]) => {
    const configured = p.configured ? 'configured' : `NOT configured (${p.auth.envVars.join(', ')})`;
    return `${p.id}  ${p.name}\n  status: ${p.integrationStatus}; ${p.enabled ? 'enabled' : 'disabled'}; ${configured}\n  countries: ${p.countries.join(', ')}; auth: ${p.auth.kind}\n  ${p.limitations.join('\n  ')}\n`;
  };
  return list.map(entry).join('\n');
}

export function renderProviderStatuses(list: ProviderStatuses): string {
  const entry = (x: ProviderStatuses[number]) =>
    `${x.ok ? '✓' : '✗'} ${x.provider}: ${x.status} — ${x.message}${x.hint ? `\n    hint: ${x.hint}` : ''}${x.latencyMs !== undefined ? ` (${x.latencyMs} ms)` : ''}`;
  return list.map(entry).join('\n') + '\n';
}

export function renderCoverage(list: Coverage): string {
  const provider = (p: Coverage[number]['providers'][number]) =>
    `  - ${p.id} (${p.coverage}; ${p.integrationStatus}${p.configured ? '' : '; not configured'})\n    people filters: ${p.supportedFilters.people.join(', ') || '—'}\n    fields: ${p.dataFields.join(', ')}`;
  const country = (c: Coverage[number]) => `${c.country}:\n${c.providers.map(provider).join('\n') || '  no provider'}${c.note ? `\n  note: ${c.note}` : ''}`;
  return list.map(country).join('\n') + '\n';
}

export function renderProfileList(list: ProfileListing): string {
  const entry = (p: ProfileListing[number]) => `${p.valid ? ' ' : '!'} ${p.name}  ${p.description ?? ''}\n    ${p.path}${p.error ? `\n    ${p.error}` : ''}`;
  return list.map(entry).join('\n') + '\n';
}

export function renderStoredResultSets(list: StoredResultSets): string {
  const entry = (r: StoredResultSets[number]) =>
    `${r.id}  ${r.kind}${r.profile ? ` (${r.profile})` : ''}  ${r.people} people, ${r.companies} companies  ${r.createdAt}  expires ${r.expiresAt.slice(0, 10)}`;
  return list.map(entry).join('\n') + '\n';
}
