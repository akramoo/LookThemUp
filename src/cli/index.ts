#!/usr/bin/env node
/** LookThemUp CLI. Every command calls the same application services as the MCP server. */
import { readFileSync } from 'node:fs';
import { Command, Option } from 'commander';
import { z } from 'zod';
import { COMPANY_SEARCH_FLAGS, PEOPLE_SEARCH_FLAGS, type CliFlag, type LookThemUp } from '../app/lookthemup.js';
import { SourceKind, type ResultSet } from '../core/domain.js';
import { LookThemUpError, toStructuredError } from '../core/errors.js';
import {
  renderCompanyProfile,
  renderCoverage,
  renderPersonProfile,
  renderProfileList,
  renderProviderList,
  renderProviderStatuses,
  renderResultSet,
  renderStoredResultSets,
  renderVerification,
} from '../rendering/index.js';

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
/** A commander option for a search flag declared with the Search Filters (or the search controls). */
function flagOption(f: CliFlag): Option {
  const option = new Option(f.flags, f.description);
  if (f.kind === 'list') option.argParser(collect);
  if (f.kind === 'int') option.argParser(int);
  if (f.choices) option.choices(f.choices);
  return option;
}

/** The search input the given flags carry, keyed by the input names the declarations use. */
function inputFromFlags<T>(flags: CliFlag[], opts: Record<string, unknown>): T {
  const input: Record<string, unknown> = {};
  for (const f of flags) {
    const v = opts[new Option(f.flags).attributeName()];
    if (v === undefined) continue;
    input[f.input] = f.whenSet === undefined ? v : v ? f.whenSet : undefined;
  }
  return input as T;
}
const formatOption = () => new Option('-f, --format <format>', 'output format').choices(['table', 'json', 'csv']).default('table');

/** What every command needs: the application, the output channel and the three ways to print a result. */
interface Context {
  app: () => LookThemUp;
  io: CliIO;
  show: <T>(data: T, format: Format, render: (data: T) => string) => void;
  showResultSet: (rs: ResultSet, format: Format) => void;
}

function buildContext(getApp: () => LookThemUp, io: CliIO): Context {
  const show: Context['show'] = (data, format, render) => io.out(format === 'json' ? JSON.stringify(data, null, 2) + '\n' : render(data));
  const showResultSet = (rs: ResultSet, format: Format) => (format === 'csv' ? io.out(getApp().toCsv(rs)) : show(rs, format, renderResultSet));
  return { app: getApp, io, show, showResultSet };
}

function registerSearch(program: Command, { app, showResultSet }: Context): void {
  const search = program.command('search').description('Search people or companies');
  const searchCommand = <T>(name: string, description: string, flags: CliFlag[], run: (input: T) => Promise<ResultSet>) => {
    const command = search.command(name).description(description);
    for (const f of flags) command.addOption(flagOption(f));
    command.addOption(formatOption()).action(async (o) => showResultSet(await run(inputFromFlags<T>(flags, o)), o.format));
  };
  searchCommand('people', 'Search people by name, role, company, place and industry', PEOPLE_SEARCH_FLAGS, (i: Parameters<LookThemUp['searchPeople']>[0]) => app().searchPeople(i));
  searchCommand('companies', 'Search companies', COMPANY_SEARCH_FLAGS, (i: Parameters<LookThemUp['searchCompanies']>[0]) => app().searchCompanies(i));
}

function registerGet(program: Command, { app, show }: Context): void {
  const get = program.command('get').description('Get one person or company');
  get
    .command('person [name]')
    .description('Person profile: by name (fresh lookup) or from a Result Set')
    .option('--company <company>', 'company name or SIREN to narrow')
    .option('--result-set <id>')
    .option('--person <id>')
    .option('-c, --country <country>', 'country (repeatable)', collect)
    .addOption(formatOption())
    .action(async (name, o) => show(await app().getPersonProfile({ name, company: o.company, resultSetId: o.resultSet, personId: o.person, countries: o.country }), o.format, renderPersonProfile));
  get
    .command('company <registrationNumber>')
    .description('Company profile by SIREN')
    .option('-c, --country <country>', 'country', 'FR')
    .option('-p, --provider <id>', 'provider id (repeatable)', collect)
    .addOption(formatOption())
    .action(async (reg, o) => show(await app().getCompanyProfile({ registrationNumber: reg, country: o.country, providers: o.provider }), o.format, renderCompanyProfile));
}

function registerPersonCommands(program: Command, { app, show, showResultSet }: Context): void {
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
      const rs = await app().getProfessionalHistory({ name, company: o.company, resultSetId: o.resultSet, personId: o.person, countries: o.country }, !!o.executive);
      showResultSet(rs, o.format);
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
      const sources = (o.url ?? []).map((url: string) => ({ url, sourceKind: o.kind, confirmedSelfIdentification: !!o.confirmedSelfIdentification }));
      const r = await app().verifyPerson({ name, company: o.company, resultSetId: o.resultSet, personId: o.person, backgroundCriterion: o.background, sources });
      show(r, o.format, renderVerification);
    });
}

function registerProviders(program: Command, { app, show }: Context): void {
  const providers = program.command('providers').description('Data providers');
  providers
    .command('list')
    .addOption(formatOption())
    .action((o) => show(app().listProviders(), o.format, renderProviderList));
  providers
    .command('test [ids...]')
    .description('Test connectivity and authentication')
    .addOption(formatOption())
    .action(async (ids: string[], o) => show(await app().checkProviderStatus(ids), o.format, renderProviderStatuses));

  program
    .command('coverage')
    .description('Provider coverage')
    .command('show <country>')
    .addOption(formatOption())
    .action((country, o) => show(app().getCountryCoverage(country), o.format, renderCoverage));
}

function registerProfiles(program: Command, { app, io, show, showResultSet }: Context): void {
  const profiles = program.command('profiles').description('Research Profiles');
  profiles
    .command('list')
    .addOption(formatOption())
    .action((o) => show(app().listProfiles(), o.format, renderProfileList));
  profiles.command('show <name>').action((name) => io.out(JSON.stringify(app().getProfile(name), null, 2) + '\n'));
  profiles.command('validate <file>').action((file) => io.out(`✓ ${app().profileFromText(readFileSync(file, 'utf8')).name} is valid\n`));
  profiles
    .command('save <file>')
    .description('Validate and save a profile YAML into your profiles folder')
    .action((file) => {
      const saved = app().saveProfile(app().profileFromText(readFileSync(file, 'utf8')));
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
      const candidates = o.candidates ? app().candidatesFromText(readFileSync(o.candidates, 'utf8')) : undefined;
      showResultSet(await app().runProfile(name, { candidates, limit: o.limit, page: o.page, providers: o.provider }), o.format);
    });
}

function registerResults(program: Command, { app, io, show, showResultSet }: Context): void {
  const results = program.command('results').description('Stored Result Sets');
  results
    .command('list')
    .addOption(formatOption())
    .action((o) => show(app().listResultSets(), o.format, renderStoredResultSets));
  results
    .command('show <id>')
    .addOption(formatOption())
    .action((id, o) => showResultSet(app().getResultSet(id), o.format));
  results
    .command('export <id>')
    .addOption(new Option('-f, --format <format>').choices(['json', 'csv']).default('json'))
    .option('-o, --out <file>', 'write to file instead of stdout')
    .action((id, o) => {
      const r = app().exportResults(id, o.format, o.out);
      if (r.path) io.err(`Wrote ${r.rows} rows to ${r.path}\n`);
      else io.out(r.content!);
    });
}

function registerData(program: Command, { app, io }: Context): void {
  const data = program.command('data').description('Retention, deletion and removal requests');
  data
    .command('purge')
    .description('Delete expired data (default), everything (--all), or one Result Set')
    .option('--all', 'delete all Result Sets and cache (the Suppression List is kept)')
    .option('--result-set <id>')
    .action((o) => {
      const r = app().purge({ all: o.all, resultSetId: o.resultSet });
      io.out(`Deleted ${r.resultSets} Result Set(s) and ${r.cache} cache entr${r.cache === 1 ? 'y' : 'ies'}.\n`);
    });
  data
    .command('forget <name>')
    .description('Remove a person everywhere and never re-add them (removal on request)')
    .option('--company <company>', 'only at this company (avoids hiding namesakes)')
    .option('--note <note>')
    .action((name, o) => {
      const r = app().forget({ name, company: o.company, note: o.note });
      io.out(`Removed ${r.removedPeople} person record(s). ${r.note}\n`);
    });
  data
    .command('suppression')
    .description('Show the Suppression List')
    .action(() => io.out(app().listSuppression().map((s) => `${s.displayName}${s.companyKey ? ` @ ${s.companyKey}` : ''}  (${s.createdAt})`).join('\n') + '\n'));
}

function registerMcp(program: Command): void {
  program
    .command('mcp')
    .description('MCP server')
    .command('start')
    .description('Start the MCP server on stdio')
    .action(async () => {
      const { startMcp } = await import('../mcp/main.js');
      startMcp();
    });
}

export function buildProgram(getApp: () => LookThemUp, io: CliIO = { out: (s) => process.stdout.write(s), err: (s) => process.stderr.write(s) }): Command {
  const program = new Command('lookthemup')
    .description('People discovery and professional intelligence from official registries and public sources.')
    .version('0.1.0')
    .showHelpAfterError()
    .exitOverride();
  program.configureOutput({ writeOut: io.out, writeErr: io.err });

  const context = buildContext(getApp, io);
  registerSearch(program, context);
  registerGet(program, context);
  registerPersonCommands(program, context);
  registerProviders(program, context);
  registerProfiles(program, context);
  registerResults(program, context);
  registerData(program, context);
  registerMcp(program);
  return program;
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
