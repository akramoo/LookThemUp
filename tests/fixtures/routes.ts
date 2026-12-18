import { companyA, companyB, companyC, page } from './recherche-entreprises.js';
import { ceoRows, countryFR, empty, enrichRows } from './wikidata.js';
import { html, json } from '../helpers.js';

/** Default fake network: Recherche d'entreprises + Wikidata + a couple of public pages. */
export function defaultRoutes(extra: Array<[string | RegExp, (u: URL) => Response | Promise<Response>]> = []): Array<[string | RegExp, (u: URL) => Response | Promise<Response>]> {
  return [
    ...extra,
    ['recherche-entreprises.api.gouv.fr/search', (u) => {
      if (u.searchParams.get('nom_personne')) return json(page([companyA, companyB, companyC]));
      if (u.searchParams.get('q') === '900000001') return json(page([companyA]));
      return json(page([companyA, companyB]));
    }],
    [/sparql\?.*VALUES\+%3Fx/, () => json(enrichRows)],
    [/sparql\?.*P297/, () => json(countryFR)],
    [/sparql\?.*ps%3AP169/, () => json(ceoRows)],
    [/sparql/, () => json(empty)],
    ['wikidata.org/w/api.php', () => json({ search: [{ id: 'Q900001' }] })],
    ['/robots.txt', () => new Response('User-agent: *\nDisallow: /private/\n', { status: 200 })],
    ['news.example.test/interview', () =>
      html(`<html><head><title>Interview</title><meta property="article:published_time" content="2025-02-01"></head>
      <body><nav>menu</nav><p>Karim Exemple, président d'Exemple Logiciel, raconte son parcours.
      « Je suis franco-algérien et fier de mes origines », explique-t-il. Il est musulman pratiquant.</p></body></html>`)],
    ['news.example.test/private/', () => html('<p>secret</p>')],
    ['members.example.test/list', () =>
      html(`<ul><li class="m"><span class="n">Karim Exemple</span><span class="c">Exemple Logiciel</span><a href="/p/karim">profil</a></li>
      <li class="m"><span class="n">Nadia Inconnue</span><span class="c">Nulle Part SARL</span></li></ul>`)],
    ['members.example.test/p/karim', () => html('<p>Karim Exemple — membre du réseau, d’origine algérienne, CEO d’Exemple Logiciel.</p>')],
  ];
}
