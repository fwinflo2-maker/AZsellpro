// Catalogue gardé sur le poste pour la page hors connexion (public/hors-ligne.html).

export interface OfflineCatalog {
  userId: string;
  company: string;
  at: number;
  defaultAgencyId: string;
  canChooseAgency: boolean;
  agencies: { id: string; name: string }[];
  customers: { id: string; name: string; code: string; isCounter: boolean; terms: number }[];
  items: { id: string; sku: string; name: string; price: number }[];
  reps: { id: string; name: string; agencyId: string | null }[];
}

/** Même clé que dans public/hors-ligne.html. */
export const OFFLINE_CATALOG_KEY = "azp.offline.catalog";

export function clearOfflineCatalog() {
  try {
    window.localStorage.removeItem(OFFLINE_CATALOG_KEY);
  } catch {
    // Stockage indisponible : rien à effacer.
  }
}
