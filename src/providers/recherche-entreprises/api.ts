/** The shapes of the API Recherche d'entreprises that the adapter reads. */

export const PROVIDER_ID = 'recherche-entreprises';
export const BASE = 'https://recherche-entreprises.api.gouv.fr';
export const PUBLIC_PAGE = 'https://annuaire-entreprises.data.gouv.fr/entreprise/';
export const PER_PAGE = 25;

export interface ReDirigeant {
  type_dirigeant?: string;
  nom?: string | null;
  prenoms?: string | null;
  date_de_naissance?: string | null;
  qualite?: string | null;
  siren?: string;
  denomination?: string;
}

export interface ReResult {
  siren: string;
  nom_complet?: string;
  nom_raison_sociale?: string | null;
  activite_principale?: string | null;
  etat_administratif?: string;
  date_creation?: string | null;
  tranche_effectif_salarie?: string | null;
  opposition_diffusion_commerciale?: boolean;
  siege?: { libelle_commune?: string | null; code_postal?: string | null; region?: string | null; departement?: string | null; adresse?: string | null };
  dirigeants?: ReDirigeant[];
}

export interface ReResponse {
  results: ReResult[];
  total_results: number;
  page: number;
  per_page: number;
  total_pages: number;
}
