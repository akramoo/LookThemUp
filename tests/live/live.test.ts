/**
 * Live checks against the real, key-free public APIs. They prove the adapters work against today's
 * responses (integration status "live-tested"). INPI needs an account and is skipped unless
 * INPI_USERNAME / INPI_PASSWORD are set.
 */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../src/app/create.js';
import { FileConfig } from '../../src/config/index.js';
import { silentLogger } from '../../src/logging/index.js';
import { Storage } from '../../src/storage/db.js';

const app = createApp({
  config: {
    ...FileConfig.parse({}),
    dataDir: mkdtempSync(join(tmpdir(), 'ltu-live-')),
    logLevel: 'silent',
    userAgent: process.env.LOOKTHEMUP_USER_AGENT || 'LookThemUp-live-tests/0.1 (+https://github.com/akramoo/LookThemUp)',
    credentials: process.env.INPI_USERNAME && process.env.INPI_PASSWORD ? { inpi: { username: process.env.INPI_USERNAME, password: process.env.INPI_PASSWORD } } : {},
  },
  storage: Storage.inMemory(),
  logger: silentLogger(),
});

describe('live: Recherche d’entreprises', () => {
  it('connection check', async () => {
    const [r] = await app.checkProviderStatus(['recherche-entreprises']);
    expect(r).toMatchObject({ ok: true, status: 'ok' });
  });

  it('finds current CEOs of software companies in Île-de-France with provenance', async () => {
    const rs = await app.searchPeople({ countries: ['FR'], regions: ['Île-de-France'], roles: ['CEO'], industries: ['software'], limit: 5, crossReference: false });
    const re = rs.providerReports.find((p) => p.provider === 'recherche-entreprises')!;
    expect(re.status).toBe('ok');
    expect(rs.people.length).toBeGreaterThan(0);
    for (const p of rs.people) {
      expect(p.appointments[0]!.sources[0]!.sourceUrl).toMatch(/^https:\/\/annuaire-entreprises\.data\.gouv\.fr\/entreprise\/\d{9}$/);
      expect(['ceo', 'managing_director']).toContain(p.appointments[0]!.roleCategory);
    }
  });

  it('finds a person it listed again by name, in a people search and in professional history', async () => {
    const first = await app.searchPeople({ countries: ['FR'], registrationNumber: '322306440', roles: ['CEO'], providers: ['recherche-entreprises'], crossReference: false });
    const name = first.people[0]!.fullName;
    const byName = await app.searchPeople({ countries: ['FR'], name, providers: ['recherche-entreprises'], crossReference: false });
    expect(byName.people.map((p) => p.fullName)).toContain(name);
    const history = await app.getProfessionalHistory({ name, countries: ['FR'], providers: ['recherche-entreprises'] });
    expect(history.people.map((p) => p.fullName)).toContain(name);
    expect(JSON.stringify([byName, history])).not.toMatch(/\b(19|20)\d\d-\d\d\b(?!-)/); // no birth month leaves the app
  });

  it('gets a company by SIREN', async () => {
    const r = await app.getCompanyProfile({ registrationNumber: '322306440', providers: ['recherche-entreprises'] }); // Dassault Systèmes
    expect(r.company?.name).toMatch(/DASSAULT SYSTEMES/);
    expect(r.company?.officers.length).toBeGreaterThan(0);
  });
});

describe('live: Wikidata', () => {
  it('connection check', async () => {
    const [r] = await app.checkProviderStatus(['wikidata']);
    expect(r).toMatchObject({ ok: true });
  });

  it('cross-references a registry CEO (corroboration from an independent lineage)', async () => {
    const rs = await app.searchPeople({ countries: ['FR'], registrationNumber: '322306440', roles: ['CEO'], providers: ['recherche-entreprises', 'wikidata'] });
    const wd = rs.providerReports.find((p) => p.provider === 'wikidata');
    expect(wd?.status === 'failed').toBe(false);
    expect(rs.people.length).toBeGreaterThan(0);
  });
});

describe.skipIf(!process.env.INPI_USERNAME)('live: INPI RNE', () => {
  it('logs in', async () => {
    const [r] = await app.checkProviderStatus(['inpi']);
    expect(r).toMatchObject({ ok: true });
  });
});
