// Synthetic responses shaped like https://recherche-entreprises.api.gouv.fr/search (fictional people and companies).
export const companyA = {
  siren: '900000001',
  nom_complet: 'EXEMPLE LOGICIEL',
  nom_raison_sociale: 'EXEMPLE LOGICIEL',
  activite_principale: '62.01Z',
  etat_administratif: 'A',
  date_creation: '2018-04-02',
  tranche_effectif_salarie: '12',
  opposition_diffusion_commerciale: false,
  siege: { libelle_commune: 'PARIS', code_postal: '75011', region: '11', departement: '75' },
  dirigeants: [
    { nom: 'EXEMPLE', prenoms: 'KARIM AHMED', annee_de_naissance: '1980', date_de_naissance: '1980-03', qualite: 'Président de SAS', nationalite: 'Française', type_dirigeant: 'personne physique' },
    { nom: 'FICTIF', prenoms: 'YASMINE', annee_de_naissance: '1985', date_de_naissance: '1985-07', qualite: 'Directeur Général', nationalite: null, type_dirigeant: 'personne physique' },
    { nom: '[PROTÉGÉ]', prenoms: '[PROTÉGÉ]', qualite: 'Directeur Général délégué', type_dirigeant: 'personne physique' },
    { siren: '900000099', denomination: 'AUDIT FICTIF SA', qualite: 'Commissaire aux comptes titulaire', type_dirigeant: 'personne morale' },
  ],
};

export const companyB = {
  siren: '900000002',
  nom_complet: 'DEMO TELECOM',
  activite_principale: '61.20Z',
  etat_administratif: 'A',
  date_creation: '2020-09-15',
  opposition_diffusion_commerciale: true,
  siege: { libelle_commune: 'LYON', code_postal: '69002', region: '84', departement: '69' },
  dirigeants: [
    // Same person as in company A: same name + same birth month/year.
    { nom: 'EXEMPLE', prenoms: 'KARIM', date_de_naissance: '1980-03', qualite: 'Gérant', type_dirigeant: 'personne physique' },
  ],
};

export const companyC = {
  siren: '900000003',
  nom_complet: 'AUTRE SOCIETE',
  activite_principale: '70.22Z',
  etat_administratif: 'A',
  siege: { libelle_commune: 'NANTES', code_postal: '44000', region: '52', departement: '44' },
  dirigeants: [
    // A namesake born another year: must NOT be merged with Karim Exemple (1980-03).
    { nom: 'EXEMPLE', prenoms: 'KARIM', date_de_naissance: '1975-01', qualite: 'Président de SAS', type_dirigeant: 'personne physique' },
  ],
};

export function page(results: unknown[], page = 1, total_pages = 1) {
  return { results, total_results: results.length, page, per_page: 25, total_pages };
}
