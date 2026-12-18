import { describe, expect, it } from 'vitest';
import { defaultRoutes } from '../fixtures/routes.js';
import { fakeFetch, makeApp } from '../helpers.js';

describe('exports preserve provenance', () => {
  it('CSV rows carry sources, lineages, statuses and retrieval times', async () => {
    const app = makeApp({ fetch: fakeFetch(defaultRoutes()) });
    const rs = await app.searchPeople({ countries: ['FR'], roles: ['CEO'] });
    const csv = app.exportResults(rs.id, 'csv').content!;
    const [header, ...rows] = csv.trim().split('\n');
    expect(header).toContain('sources');
    expect(header).toContain('lineages');
    expect(header).toContain('appointment_status');
    expect(rows.length).toBeGreaterThan(0);
    expect(csv).toContain('recherche-entreprises:https://annuaire-entreprises.data.gouv.fr/entreprise/900000001');
    expect(csv).not.toMatch(/1980-03/);
  });

  it('JSON export includes licence attribution', async () => {
    const app = makeApp({ fetch: fakeFetch(defaultRoutes()) });
    const rs = await app.searchPeople({ countries: ['FR'], roles: ['CEO'] });
    const j = JSON.parse(app.exportResults(rs.id, 'json').content!);
    expect(j.attribution.map((a: { provider: string }) => a.provider)).toEqual(expect.arrayContaining(['recherche-entreprises', 'wikidata']));
    expect(j.attribution[0].license).toBeTruthy();
  });

  it('expired or unknown Result Sets give a clear error', () => {
    expect(() => makeApp().exportResults('rs_missing', 'csv')).toThrow(/not found or expired/);
  });
});
