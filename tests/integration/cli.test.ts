import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { buildProgram } from '../../src/cli/index.js';
import { defaultRoutes } from '../fixtures/routes.js';
import { fakeFetch, makeApp } from '../helpers.js';

async function run(args: string[], app = makeApp({ fetch: fakeFetch(defaultRoutes()) })) {
  let out = '';
  let err = '';
  const program = buildProgram(() => app, { out: (s) => (out += s), err: (s) => (err += s) });
  await program.parseAsync(['node', 'lookthemup', ...args]);
  return { out, err, app };
}

describe('CLI (shared services, injected app)', () => {
  it('search people as a table shows statuses, sources and the Result Set id', async () => {
    const { out } = await run(['search', 'people', '--country', 'France', '--role', 'CEO', '--industry', 'software']);
    expect(out).toMatch(/Karim Exemple\s+\[(confirmed|corroborated)\]/);
    expect(out).toContain('source: recherche-entreprises https://annuaire-entreprises.data.gouv.fr/entreprise/900000001');
    expect(out).toMatch(/Result Set: rs_/);
    expect(out).toMatch(/wikidata: skipped/);
  });

  it('JSON and CSV output', async () => {
    const j = await run(['search', 'people', '-c', 'FR', '-r', 'CEO', '-f', 'json']);
    expect(JSON.parse(j.out).people.length).toBeGreaterThan(0);
    const c = await run(['search', 'people', '-c', 'FR', '-r', 'CEO', '-f', 'csv']);
    expect(c.out.split('\n')[0]).toMatch(/^person_id,full_name/);
  });

  it('search flags fill the same inputs the declarations name', async () => {
    const app = makeApp({ fetch: fakeFetch(defaultRoutes()) });
    const people = vi.spyOn(app, 'searchPeople');
    await run(
      ['search', 'people', '-n', 'Karim Exemple', '--alt-name', 'Karim Exemple Jr', '-r', 'CEO,Founder', '--title', 'PDG', '--company', 'Exemple', '--siren', '900000001', '--status', 'active', '--all-appointments',
        '--min-status', 'confirmed', '--no-cross-reference', '-c', 'FR', '--region', 'Île-de-France', '--departement', '75', '--postal-code', '75001', '--city', 'Paris', '-i', 'software', '-k', 'exemple',
        '--size', '12', '-p', 'recherche-entreprises', '-l', '5', '--page', '2', '-f', 'json'],
      app,
    );
    expect(people.mock.calls[0]![0]).toEqual({
      name: 'Karim Exemple', alternativeNames: ['Karim Exemple Jr'], roles: ['CEO', 'Founder'], title: 'PDG', company: 'Exemple', registrationNumber: '900000001', companyStatus: 'active', currentOnly: false,
      minimumStatus: 'confirmed', crossReference: false, countries: ['FR'], regions: ['Île-de-France'], departements: ['75'], postalCodes: ['75001'], cities: ['Paris'], industries: ['software'],
      keywords: ['exemple'], companySize: '12', providers: ['recherche-entreprises'], limit: 5, page: 2,
    });
    const companies = vi.spyOn(app, 'searchCompanies');
    await run(['search', 'companies', '-n', 'exemple', '--siren', '900000001', '--status', 'ceased', '-c', 'FR', '--size', '12', '-f', 'json'], app);
    expect(companies.mock.calls[0]![0]).toEqual({ name: 'exemple', registrationNumber: '900000001', status: 'ceased', countries: ['FR'], companySize: '12' });
  });

  it('results export writes a file with provenance', async () => {
    const app = makeApp({ fetch: fakeFetch(defaultRoutes()) });
    const { out } = await run(['search', 'companies', '--name', 'exemple', '-f', 'json'], app);
    const id = JSON.parse(out).id;
    const file = join(mkdtempSync(join(tmpdir(), 'ltu-')), 'out.csv');
    const r = await run(['results', 'export', id, '-f', 'csv', '-o', file], app);
    expect(r.err).toMatch(/Wrote/);
    expect(readFileSync(file, 'utf8')).toContain('annuaire-entreprises.data.gouv.fr');
  });

  it('profiles list/validate and run with a candidates file', async () => {
    const { out } = await run(['profiles', 'list']);
    expect(out).toContain('arab-business-leaders-france');
    const dir = mkdtempSync(join(tmpdir(), 'ltu-'));
    writeFileSync(join(dir, 'bad.yaml'), 'name: Bad Name\n');
    await expect(run(['profiles', 'validate', join(dir, 'bad.yaml')])).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    const cand = join(dir, 'c.json');
    writeFileSync(cand, JSON.stringify([{ name: 'Karim Exemple', sourceUrl: 'https://news.example.test/interview', sourceKind: 'interview' }]));
    const r = await run(['profiles', 'run', 'arab-business-leaders-france', '--candidates', cand]);
    expect(r.out).toMatch(/Arab background \(self-identified\): needs_review/);
  });

  it('providers, coverage, data forget', async () => {
    expect((await run(['providers', 'list'])).out).toMatch(/inpi[\s\S]*NOT configured/);
    expect((await run(['providers', 'test', 'inpi'])).out).toMatch(/✗ inpi: not_configured/);
    expect((await run(['coverage', 'show', 'maghreb'])).out).toMatch(/DZ:[\s\S]*wikidata/);
    expect((await run(['data', 'forget', 'Yasmine Fictif', '--company', '900000001'])).out).toMatch(/Removed 0/);
  });
});

describe('CLI process', () => {
  it('runs as a real process and reports errors with exit codes', () => {
    const env = { ...process.env, LOOKTHEMUP_DATA_DIR: mkdtempSync(join(tmpdir(), 'ltu-')), LOOKTHEMUP_LOG_LEVEL: 'silent' };
    const tsx = join(process.cwd(), 'node_modules', 'tsx', 'dist', 'cli.mjs');
    const out = execFileSync(process.execPath, [tsx, 'src/bin.ts', 'profiles', 'list'], { env, encoding: 'utf8' });
    expect(out).toContain('tech-ceos-france');
    let code = 0;
    let stderr = '';
    try {
      execFileSync(process.execPath, [tsx, 'src/bin.ts', 'profiles', 'show', 'nope'], { env, encoding: 'utf8', stdio: 'pipe' });
    } catch (e) {
      code = (e as { status: number }).status;
      stderr = String((e as { stderr: string }).stderr);
    }
    expect(code).toBe(1);
    expect(stderr).toMatch(/Error \[NOT_FOUND\]: Research Profile "nope" not found/);
  });
});
