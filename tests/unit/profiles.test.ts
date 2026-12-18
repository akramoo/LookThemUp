import { describe, expect, it } from 'vitest';
import { parseProfileText } from '../../src/profiles/loader.js';
import { ResearchProfile } from '../../src/profiles/schema.js';
import { defaultRoutes } from '../fixtures/routes.js';
import { fakeFetch, makeApp } from '../helpers.js';

describe('Research Profile validation', () => {
  it('ships valid built-in profiles', () => {
    const app = makeApp();
    const list = app.listProfiles();
    expect(list.map((p) => p.name)).toEqual(expect.arrayContaining(['arab-business-leaders-france', 'tech-ceos-france', 'ai-founders-paris']));
    expect(list.every((p) => p.valid)).toBe(true);
  });

  it('rejects registry-first discovery for background profiles (ADR-0002)', () => {
    const r = ResearchProfile.safeParse({ name: 'x', background: { criterion: 'Some background' }, discovery: 'registry_first' });
    expect(r.success).toBe(false);
  });

  it('refuses religion as a background criterion (ADR-0001)', () => {
    const r = parseProfileText('name: x\nbackground:\n  criterion: Muslim executives\n');
    expect(r.error).toMatch(/does not record religion/);
  });

  it('only allows self-identification evidence', () => {
    expect(ResearchProfile.safeParse({ name: 'x', background: { criterion: 'Some background', evidence: 'name_inference' } }).success).toBe(false);
  });

  it('rejects unknown keys (typos do not silently disable checks)', () => {
    expect(ResearchProfile.safeParse({ name: 'x', verificaton: {} }).success).toBe(false);
  });

  it('saves and reloads a user profile', () => {
    const app = makeApp();
    const saved = app.saveProfile({ name: 'my-telecom-gerants', roles: ['Gérant'], industries: ['telecom'], geography: { countries: ['FR'] } });
    expect(app.getProfile('my-telecom-gerants').roles).toEqual(['Gérant']);
    expect(saved.path).toMatch(/my-telecom-gerants\.yaml$/);
  });
});

describe('Research Profile execution', () => {
  it('registry_first profile runs a filtered search with the profile’s verification level', async () => {
    const rs = await makeApp({ fetch: fakeFetch(defaultRoutes()) }).runProfile('tech-ceos-france');
    expect(rs.profile).toBe('tech-ceos-france');
    expect(rs.people.every((p) => ['confirmed', 'corroborated'].includes(p.overallStatus))).toBe(true);
  });

  it('seed_first profile without candidates explains what is needed', async () => {
    const rs = await makeApp({ fetch: fakeFetch(defaultRoutes()) }).runProfile('arab-business-leaders-france');
    expect(rs.people).toHaveLength(0);
    expect(rs.warnings.join(' ')).toMatch(/public sources where they describe themselves/);
  });

  it('seed_first: candidate -> registry verification -> evidence; background needs review until confirmed', async () => {
    const app = makeApp({ fetch: fakeFetch(defaultRoutes()) });
    const rs = await app.runProfile('arab-business-leaders-france', {
      candidates: [{ name: 'Karim Exemple', company: 'Exemple Logiciel', sourceUrl: 'https://news.example.test/interview', sourceKind: 'interview' }],
    });
    expect(rs.people).toHaveLength(1);
    const p = rs.people[0]!;
    expect(p.fullName).toBe('Karim Exemple');
    const appt = p.appointments.find((a) => a.company.registrationNumber === '900000001')!;
    expect(appt.verificationStatus).toBe('corroborated');
    expect(appt.evidence.some((e) => e.outcome === 'supports' && e.sourceUrl.includes('interview'))).toBe(true);
    const claim = p.claims[0]!;
    expect(claim.status).toBe('needs_review');
    expect(claim.evidence[0]!.snippet).toMatch(/franco-algérien/);
    // Religion is never recorded, even if the page mentions it.
    expect(JSON.stringify(rs)).not.toMatch(/musulman/i);
  });

  it('seed_first: confirmed Self-Identification makes the Background Claim supported', async () => {
    const rs = await makeApp({ fetch: fakeFetch(defaultRoutes()) }).runProfile('arab-business-leaders-france', {
      candidates: [{ name: 'Karim Exemple', sourceUrl: 'https://news.example.test/interview', sourceKind: 'interview', confirmedSelfIdentification: true }],
    });
    expect(rs.people[0]!.claims[0]).toMatchObject({ status: 'supported' });
    expect(rs.people[0]!.claims[0]!.evidence[0]).toMatchObject({ selfIdentification: true, sourceKind: 'interview' });
  });

  it('seed_first: confirmation is ignored for non-self-identification source kinds', async () => {
    const rs = await makeApp({ fetch: fakeFetch(defaultRoutes()) }).runProfile('arab-business-leaders-france', {
      candidates: [{ name: 'Karim Exemple', sourceUrl: 'https://news.example.test/interview', sourceKind: 'press', confirmedSelfIdentification: true }],
    });
    expect(rs.people[0]!.claims[0]!.status).not.toBe('supported');
  });

  it('seed_first: Seed Source with selectors; unknown people are kept as unverified then filtered by the verification level', async () => {
    const app = makeApp({ fetch: fakeFetch(defaultRoutes()) });
    app.saveProfile({
      name: 'network-test',
      geography: { countries: ['FR'] },
      roles: ['CEO'],
      background: { criterion: 'Test background', keywords: ["d'origine algérienne"] },
      seeds: [{ url: 'https://members.example.test/list', kind: 'network_membership', selectors: { item: 'li.m', name: '.n', company: '.c', link: 'a' } }],
    });
    const rs = await app.runProfile('network-test');
    expect(rs.people.map((p) => p.fullName)).toEqual(['Karim Exemple']);
    expect(rs.excludedCount).toBe(1); // Nadia Inconnue: no registry match -> unverified -> left out (professional_position: required)
    expect(rs.warnings.join(' ')).toMatch(/not found in registries/);
    expect(rs.people[0]!.claims[0]!.evidence[0]!.sourceUrl).toBe('https://members.example.test/p/karim');
  });

  it('seed_first: a company-scoped suppression keeps the Person’s Evidence and Background Claim from pages read for the hidden record', async () => {
    const app = makeApp({ fetch: fakeFetch(defaultRoutes()) });
    app.forget({ name: 'Karim Exemple', company: 'Exemple Logiciel' });
    const rs = await app.runProfile('arab-business-leaders-france', {
      candidates: [
        { name: 'Karim Exemple', company: 'Exemple Logiciel', sourceUrl: 'https://news.example.test/interview', sourceKind: 'interview', confirmedSelfIdentification: true },
        { name: 'Karim Exemple', company: 'Demo Telecom', sourceUrl: 'https://members.example.test/p/karim', sourceKind: 'network_membership' },
      ],
    });
    expect(rs.people).toHaveLength(1);
    const person = rs.people[0]!;
    expect(person.appointments.map((a) => a.company.name)).toEqual(['DEMO TELECOM']); // the suppressed appointment stays hidden
    expect(person.claims[0]).toMatchObject({ status: 'supported' });
    expect(person.claims[0]!.evidence.map((e) => e.sourceUrl).toSorted()).toEqual(['https://members.example.test/p/karim', 'https://news.example.test/interview']);
    expect(rs.warnings.join(' ')).toMatch(/record\(s\) hidden by the Suppression List/);
  });

  it('seed_first: the industry criterion keeps People in the industry, records the match and counts the rest as excluded', async () => {
    const app = makeApp({ fetch: fakeFetch(defaultRoutes()) });
    app.saveProfile({
      name: 'consulting-only',
      geography: { countries: ['FR'] },
      roles: ['CEO'],
      industries: ['70.22Z'],
      discovery: 'seed_first',
      background: { criterion: 'Test background', keywords: ['algérienne'] },
    });
    const rs = await app.runProfile('consulting-only', {
      candidates: [{ name: 'Karim Exemple', sourceUrl: 'https://members.example.test/p/karim', sourceKind: 'network_membership' }],
    });
    expect(rs.people.map((p) => p.appointments.map((a) => [a.company.name, a.industryMatch]))).toEqual([[['AUTRE SOCIETE', 'registry_code']]]);
    expect(rs.excludedCount).toBe(1); // the namesake born in 1980 works in software and telecom only
    expect(rs.warnings.join(' ')).toMatch(/outside the profile industries/);
  });

  it('honours robots.txt for seed pages', async () => {
    const app = makeApp({ fetch: fakeFetch(defaultRoutes()) });
    const rs = await app.runProfile('arab-business-leaders-france', {
      candidates: [{ name: 'Karim Exemple', sourceUrl: 'https://news.example.test/private/page', sourceKind: 'interview' }],
    });
    expect(rs.warnings.join(' ')).toMatch(/robots\.txt/);
  });
});
