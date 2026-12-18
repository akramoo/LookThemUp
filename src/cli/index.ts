#!/usr/bin/env node
/** LookThemUp CLI. Every command calls the same application services as the MCP server. */
import { readFileSync } from 'node:fs';
import { Command, Option } from 'commander';
import { z } from 'zod';
import type { LookThemUp } from '../app/lookthemup.js';
import { SourceKind, type Person, type ResultSet } from '../core/domain.js';
import { LookThemUpError, toStructuredError } from '../core/errors.js';
import { toCsv } from '../export/index.js';
import { SeedCandidate } from '../profiles/executor.js';
import { parseProfileText } from '../profiles/loader.js';

type Format = 'table' | 'json' | 'csv';
export interface CliIO {
  out: (s: string) => void;
  err: (s: string) => void;
}

const collect = (v: string, prev: string[] = []) => [...prev, ...v.split(',').map((x) => x.trim()).filter(Boolean)];
const int = (v: string) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1) throw new LookThemUpError('INVALID_INPUT', `Expected a positive integer, got "${v}"`);
  return n;
};
const formatOption = () => new Option('-f, --format <format>', 'output format').choices(['table', 'json', 'csv']).default('table');

export function buildProgram(getApp: () => LookThemUp, io: CliIO = { out: (s) => process.stdout.write(s), err: (s) => process.stderr.write(s) }): Command {
  const program = new Command('lookthemup')
    .description('People discovery and professional intelligence from official registries and public sources.')
    .version('0.1.0')
    .showHelpAfterError()
    .exitOverride();
  program.configureOutput({ writeOut: io.out, writeErr: io.err });

  const print = (data: unknown, format: Format, table: () => string) => {
    if (format === 'json') io.out(JSON.stringify(data, null, 2) + '\n');
    else io.out(table());
  };
  const printRs = (rs: ResultSet, format: Format) => {
    if (format === 'csv') return io.out(toCsv(rs));
    print(rs, format, () => renderResultSet(rs));
  };

  // ---------- search ----------
  const search = program.command('search').description('Search people or companies');
  const geo = (c: Command) =>
    c
      .option('-c, --country <country>', 'country: ISO code, name or group (repeatable, comma-separated)', collect)
      .option('--region <region>', 'region, e.g. "Île-de-France" (repeatable)', collect)
      .option('--departement <code>', 'French département code (repeatable)', collect)
      .option('--postal-code <code>', 'postal code (repeatable)', collect)
      .option('--city <city>', 'city name (repeatable; limited provider support)', collect)
      .option('-i, --industry <industry>', 'industry term or NAF code (repeatable)', collect)
      .option('-k, --keyword <keyword>', 'keyword in company names (repeatable)', collect)
      .option('--size <band>', 'INSEE headcount band code')
      .option('-p, --provider <id>', 'provider id (repeatable)', collect)
      .option('-l, --limit <n>', 'max results', int)
      .option('--page <n>', 'page number', int)
      .addOption(formatOption());

  geo(
    search
      .command('people')
      .description('Search people by name, role, company, place and industry')
      .option('-n, --name <name>', 'full name (Arabic script accepted)')
      .option('--alt-name <name>', 'other sourced spelling (repeatable)', collect)
      .option('-r, --role <role>', 'role: CEO, Founder, Managing Director, PDG, Gérant… (repeatable)', collect)
      .option('--title <title>', 'job title')
      .option('--company <company>', 'company name')
      .option('--siren <siren>', 'company registration number')
      .addOption(new Option('--status <status>', 'company status').choices(['active', 'ceased', 'any']))
      .option('--all-appointments', 'include past appointments')
      .addOption(new Option('--min-status <status>', 'minimum verification status').choices(['confirmed', 'corroborated', 'partially_verified', 'unverified']))
      .option('--no-cross-reference', 'do not ask independent sources to corroborate'),
  ).action(async (o) => {
    const rs = await getApp().searchPeople({
      name: o.name,
      alternativeNames: o.altName,
      roles: o.role,
      title: o.title,
      company: o.company,
      registrationNumber: o.siren,
      countries: o.country,
      regions: o.region,
      departements: o.departement,
      postalCodes: o.postalCode,
      cities: o.city,
      industries: o.industry,
      keywords: o.keyword,
      companySize: o.size,
      companyStatus: o.status,
      currentOnly: o.allAppointments ? false : undefined,
      providers: o.provider,
      minimumStatus: o.minStatus,
      crossReference: o.crossReference,
      limit: o.limit,
      page: o.page,
    });
    printRs(rs, o.format);
  });

  geo(
    search
      .command('companies')
      .description('Search companies')
      .option('-n, --name <name>', 'company name')
      .option('--siren <siren>', 'registration number')
      .addOption(new Option('--status <status>', 'company status').choices(['active', 'ceased', 'any'])),
  ).action(async (o) => {
    const rs = await getApp().searchCompanies({
      name: o.name,
      registrationNumber: o.siren,
      countries: o.country,
      regions: o.region,
      departements: o.departement,
      postalCodes: o.postalCode,
      cities: o.city,
      industries: o.industry,
      keywords: o.keyword,
      companySize: o.size,
      status: o.status,
      providers: o.provider,
      limit: o.limit,
      page: o.page,
    });
    printRs(rs, o.format);
  });

  // ---------- get ----------
  const get = program.command('get').description('Get one person or company');
  get
    .command('person [name]')
    .description('Person profile: by name (fresh lookup) or from a Result Set')
    .option('--company <company>', 'company name or SIREN to narrow')
    .option('--result-set <id>')
    .option('--person <id>')
    .option('-c, --country <country>', 'country (repeatable)', collect)
    .addOption(formatOption())
    .action(async (name, o) => {
      const r = await getApp().getPersonProfile({ name, company: o.company, resultSetId: o.resultSet, personId: o.person, countries: o.country });
      print(r, o.format, () => (r.warnings.length ? `! ${r.warnings.join('\n! ')}\n\n` : '') + r.people.map(renderPerson).join('\n') + (r.resultSetId ? `\nResult Set: ${r.resultSetId}\n` : ''));
    });
  get
    .command('company <registrationNumber>')
    .description('Company profile by SIREN')
    .option('-c, --country <country>', 'country', 'FR')
    .option('-p, --provider <id>', 'provider id (repeatable)', collect)
    .addOption(formatOption())
    .action(async (reg, o) => {
      const r = await getApp().getCompanyProfile({ registrationNumber: reg, country: o.country, providers: o.provider });
      print(r, o.format, () => {
        if (!r.company) return `Not found.\n${renderReports(r.providerReports)}`;
        const c = r.company;
        const lines = [
          `${c.name} (${c.registrationScheme ?? ''} ${c.registrationNumber ?? ''}) — ${c.status}`,
          `  NAF: ${c.industryCodes.map((i) => i.code).join(', ') || '—'}  HQ: ${[c.headquarters?.postalCode, c.headquarters?.city].filter(Boolean).join(' ') || '—'}`,
          `  Registry: ${c.registryUrl ?? '—'}`,
          ...c.officers.map((of) => `  - ${of.fullName}: ${of.role}${of.startDate ? ` since ${of.startDate}` : ''} [${of.provenance.provider}]`),
          ...c.conflicts.map((x) => `  ! conflict on ${x.field}: ${x.values.map((v) => `${v.value} (${v.provider})`).join(' vs ')}`),
        ];
        return lines.join('\n') + '\n' + renderReports(r.providerReports);
      });
    });

  program
    .command('history [name]')
    .description('All appointments (current and past) of a person')
    .option('--company <company>', 'company name or SIREN to pick the right person')
    .option('--result-set <id>')
    .option('--person <id>')
    .option('--executive', 'executive and board roles only')
    .option('-c, --country <country>', 'country (repeatable)', collect)
    .addOption(formatOption())
    .action(async (name, o) => {
      const rs = await getApp().getProfessionalHistory({ name, company: o.company, resultSetId: o.resultSet, personId: o.person, countries: o.country }, !!o.executive);
      printRs(rs, o.format);
    });

  program
    .command('verify [name]')
    .description('Cross-reference a person and record evidence from public URLs')
    .option('--company <company>')
    .option('--result-set <id>')
    .option('--person <id>')
    .option('-u, --url <url>', 'public page about the person (repeatable)', collect)
    .addOption(new Option('--kind <kind>', 'source kind for the URLs').choices(SourceKind.options).default('other'))
    .option('--confirmed-self-identification', 'the URLs are the person’s own statement of the background claim')
    .option('--background <criterion>', 'background claim to evaluate (self-identification only)')
    .addOption(formatOption())
    .action(async (name, o) => {
      const r = await getApp().verifyPerson({
        name,
        company: o.company,
        resultSetId: o.resultSet,
        personId: o.person,
        backgroundCriterion: o.background,
        sources: (o.url ?? []).map((url: string) => ({ url, sourceKind: o.kind, confirmedSelfIdentification: !!o.confirmedSelfIdentification })),
      });
      print(r, o.format, () => {
        if (r.status === 'ambiguous') return `Several people match:\n${r.candidates.map((c) => `  ${c.personId}  ${c.fullName}: ${c.appointments.join('; ')}`).join('\n')}\nRe-run with --result-set ${r.resultSetId} --person <id>.\n`;
        return renderPerson(r.person) + (r.warnings.length ? `! ${r.warnings.join('\n! ')}\n` : '') + (r.otherAppointments.length ? `Not linked (same/similar name elsewhere):\n${r.otherAppointments.map((x) => `  - ${x.fullName}: ${x.role} @ ${x.company} [${x.provider}]`).join('\n')}\n` : '');
      });
    });

  // ---------- providers & coverage ----------
  const providers = program.command('providers').description('Data providers');
  providers
    .command('list')
    .addOption(formatOption())
    .action((o) => {
      const list = getApp().listProviders();
      print(list, o.format, () =>
        list
          .map(
            (p) =>
              `${p.id}  ${p.name}\n  status: ${p.integrationStatus}; ${p.enabled ? 'enabled' : 'disabled'}; ${p.configured ? 'configured' : `NOT configured (${p.auth.envVars.join(', ')})`}\n  countries: ${p.countries.join(', ')}; auth: ${p.auth.kind}\n  ${p.limitations.join('\n  ')}\n`,
          )
          .join('\n'),
      );
    });
  providers
    .command('test [ids...]')
    .description('Test connectivity and authentication')
    .addOption(formatOption())
    .action(async (ids: string[], o) => {
      const r = await getApp().checkProviderStatus(ids);
      print(r, o.format, () => r.map((x) => `${x.ok ? '✓' : '✗'} ${x.provider}: ${x.status} — ${x.message}${x.hint ? `\n    hint: ${x.hint}` : ''}${x.latencyMs !== undefined ? ` (${x.latencyMs} ms)` : ''}`).join('\n') + '\n');
    });

  program
    .command('coverage')
    .description('Provider coverage')
    .command('show <country>')
    .addOption(formatOption())
    .action((country, o) => {
      const r = getApp().getCountryCoverage(country);
      print(r, o.format, () =>
        r
          .map((c) => `${c.country}:\n${c.providers.map((p) => `  - ${p.id} (${p.coverage}; ${p.integrationStatus}${p.configured ? '' : '; not configured'})\n    people filters: ${p.supportedFilters.people.join(', ') || '—'}\n    fields: ${p.dataFields.join(', ')}`).join('\n') || '  no provider'}${c.note ? `\n  note: ${c.note}` : ''}`)
          .join('\n') + '\n',
      );
    });

  // ---------- profiles ----------
  const profiles = program.command('profiles').description('Research Profiles');
  profiles
    .command('list')
    .addOption(formatOption())
    .action((o) => {
      const list = getApp().listProfiles();
      print(list, o.format, () => list.map((p) => `${p.valid ? ' ' : '!'} ${p.name}  ${p.description ?? ''}\n    ${p.path}${p.error ? `\n    ${p.error}` : ''}`).join('\n') + '\n');
    });
  profiles
    .command('show <name>')
    .action((name) => io.out(JSON.stringify(getApp().getProfile(name), null, 2) + '\n'));
  profiles
    .command('validate <file>')
    .action((file) => {
      const r = parseProfileText(readFileSync(file, 'utf8'));
      if (!r.profile) throw new LookThemUpError('INVALID_INPUT', `Invalid profile:\n${r.error}`);
      io.out(`✓ ${r.profile.name} is valid\n`);
    });
  profiles
    .command('save <file>')
    .description('Validate and save a profile YAML into your profiles folder')
    .action((file) => {
      const r = parseProfileText(readFileSync(file, 'utf8'));
      if (!r.profile) throw new LookThemUpError('INVALID_INPUT', `Invalid profile:\n${r.error}`);
      const saved = getApp().saveProfile(r.profile);
      io.out(`Saved ${saved.profile.name} to ${saved.path}\n`);
    });
  profiles
    .command('run [name]')
    .description('Run a profile (default: defaults.profile from the config)')
    .option('--candidates <file>', 'JSON file: [{ name, sourceUrl, sourceKind, company?, confirmedSelfIdentification? }]')
    .option('-l, --limit <n>', 'max people', int)
    .option('--page <n>', 'page', int)
    .option('-p, --provider <id>', 'provider id (repeatable)', collect)
    .addOption(formatOption())
    .action(async (name, o) => {
      const candidates = o.candidates ? z.array(SeedCandidate).parse(JSON.parse(readFileSync(o.candidates, 'utf8'))) : undefined;
      const rs = await getApp().runProfile(name, { candidates, limit: o.limit, page: o.page, providers: o.provider });
      printRs(rs, o.format);
    });

  // ---------- results ----------
  const results = program.command('results').description('Stored Result Sets');
  results
    .command('list')
    .addOption(formatOption())
    .action((o) => {
      const list = getApp().listResultSets();
      print(list, o.format, () => list.map((r) => `${r.id}  ${r.kind}${r.profile ? ` (${r.profile})` : ''}  ${r.people} people, ${r.companies} companies  ${r.createdAt}  expires ${r.expiresAt.slice(0, 10)}`).join('\n') + '\n');
    });
  results
    .command('show <id>')
    .addOption(formatOption())
    .action((id, o) => printRs(getApp().getResultSet(id), o.format));
  results
    .command('export <id>')
    .addOption(new Option('-f, --format <format>').choices(['json', 'csv']).default('json'))
    .option('-o, --out <file>', 'write to file instead of stdout')
    .action((id, o) => {
      const r = getApp().exportResults(id, o.format, o.out);
      if (r.path) io.err(`Wrote ${r.rows} rows to ${r.path}\n`);
      else io.out(r.content!);
    });

  // ---------- data ----------
  const data = program.command('data').description('Retention, deletion and removal requests');
  data
    .command('purge')
    .description('Delete expired data (default), everything (--all), or one Result Set')
    .option('--all', 'delete all Result Sets and cache (the Suppression List is kept)')
    .option('--result-set <id>')
    .action((o) => {
      const r = getApp().purge({ all: o.all, resultSetId: o.resultSet });
      io.out(`Deleted ${r.resultSets} Result Set(s) and ${r.cache} cache entr${r.cache === 1 ? 'y' : 'ies'}.\n`);
    });
  data
    .command('forget <name>')
    .description('Remove a person everywhere and never re-add them (removal on request)')
    .option('--company <company>', 'only at this company (avoids hiding namesakes)')
    .option('--note <note>')
    .action((name, o) => {
      const r = getApp().forget({ name, company: o.company, note: o.note });
      io.out(`Removed ${r.removedPeople} person record(s). ${r.note}\n`);
    });
  data
    .command('suppression')
    .description('Show the Suppression List')
    .action(() => io.out(getApp().listSuppression().map((s) => `${s.displayName}${s.companyKey ? ` @ ${s.companyKey}` : ''}  (${s.createdAt})`).join('\n') + '\n'));

  // ---------- mcp ----------
  program
    .command('mcp')
    .description('MCP server')
    .command('start')
    .description('Start the MCP server on stdio')
    .action(async () => {
      const { startMcp } = await import('../mcp/main.js');
      startMcp();
    });

  return program;
}

// ---------- rendering ----------

function renderPerson(p: Person): string {
  const lines = [`${p.fullName}  [${p.overallStatus}]  id=${p.id}`];
  if (p.sourcedNames.length > 1) lines.push(`  spellings: ${p.sourcedNames.join(' | ')}`);
  for (const a of p.appointments) {
    const dates = [a.startDate && `from ${a.startDate}`, a.endDate && `to ${a.endDate}`].filter(Boolean).join(' ');
    lines.push(`  • ${a.role} @ ${a.company.name}${a.company.registrationNumber ? ` (${a.company.registrationNumber})` : ''}${dates ? ` ${dates}` : ''} — ${a.verificationStatus}`);
    lines.push(`      ${a.statusReasons.join(' ')}`);
    for (const s of a.sources) lines.push(`      source: ${s.provider} ${s.sourceUrl ?? ''} (${s.retrievedAt.slice(0, 10)})`);
    for (const c of a.conflicts) lines.push(`      ! conflict on ${c.field}: ${c.values.map((v) => `${v.value} (${v.provider})`).join(' vs ')}`);
    for (const e of a.evidence) lines.push(`      evidence: ${e.outcome} ${e.sourceUrl}`);
    if (a.industryMatch && a.industryMatch !== 'not_checked') lines.push(`      industry match: ${a.industryMatch}`);
  }
  for (const c of p.claims) {
    lines.push(`  ◦ ${c.statement}: ${c.status} — ${c.statusReason}`);
    for (const e of c.evidence) lines.push(`      ${e.sourceKind} ${e.sourceUrl}${e.snippet ? `\n        “${e.snippet.slice(0, 200)}”` : ''}`);
  }
  for (const m of p.candidateMatches) lines.push(`  ? possibly same as ${m.fullName} (${m.personId}): ${m.reason}`);
  return lines.join('\n') + '\n';
}

function renderReports(reports: ResultSet['providerReports']): string {
  return (
    'Providers:\n' +
    reports
      .map((r) => `  ${r.provider}: ${r.status} (${r.resultCount})${r.unsupportedFilters.length ? ` ignored: ${r.unsupportedFilters.join(', ')}` : ''}${r.error && r.status !== 'skipped' ? ` — ${r.error.code}: ${r.error.message}${r.error.hint ? ` (${r.error.hint})` : ''}` : ''}${r.notes.length ? `\n    ${r.notes.join('\n    ')}` : ''}`)
      .join('\n') +
    '\n'
  );
}

function renderResultSet(rs: ResultSet): string {
  const parts: string[] = [];
  if (rs.people.length) parts.push(rs.people.map(renderPerson).join('\n'));
  for (const c of rs.companies) parts.push(`${c.name} (${c.registrationNumber ?? '—'}) ${c.status} NAF ${c.industryCodes.map((i) => i.code).join(',') || '—'} ${c.headquarters?.city ?? ''}\n  ${c.officers.map((o) => `${o.fullName} (${o.role})`).join('; ') || 'no officers listed'}\n  ${c.registryUrl ?? ''}`);
  if (!rs.people.length && !rs.companies.length) parts.push('No results.');
  if (rs.warnings.length) parts.push(`! ${rs.warnings.join('\n! ')}`);
  if (rs.excludedCount) parts.push(`(${rs.excludedCount} found but left out by the verification/industry requirements)`);
  parts.push(renderReports(rs.providerReports) + `Result Set: ${rs.id} (export: lookthemup results export ${rs.id} -f csv)`);
  return parts.join('\n\n') + '\n';
}

// ---------- entry ----------

export async function main(argv = process.argv): Promise<number> {
  const { createApp } = await import('../app/create.js');
  let app: LookThemUp | undefined;
  const program = buildProgram(() => (app ??= createApp()));
  try {
    await program.parseAsync(argv);
    return 0;
  } catch (err) {
    const code = (err as { code?: string }).code;
    if (code === 'commander.helpDisplayed' || code === 'commander.version' || code === 'commander.help') return 0;
    if (typeof code === 'string' && code.startsWith('commander.')) return 2;
    const e = err instanceof z.ZodError ? { code: 'INVALID_INPUT', message: z.prettifyError(err) } : toStructuredError(err);
    process.stderr.write(`Error [${e.code}]: ${e.message}\n${'hint' in e && e.hint ? `Hint: ${e.hint}\n` : ''}`);
    return e.code === 'INVALID_INPUT' ? 2 : 1;
  }
}
