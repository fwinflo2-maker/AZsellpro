// Libellés FR des modules et actions de permissions (partagés par les matrices).

export const MODULE_LABEL: Record<string, string> = {
  sales: "Ventes",
  purchases: "Achats",
  stock: "Stocks",
  cash: "Caisse",
  bank: "Banque",
  accounting: "Comptabilité",
  pos: "Point de vente",
  tax: "Fiscalité",
  reports: "Rapports",
  administration: "Administration",
  tiers: "Tiers",
  immobilisations: "Immobilisations",
};
export const MODULES = Object.keys(MODULE_LABEL);

/** Actions principales affichées dans les matrices (spec : Voir → Exporter). */
export const MATRIX_ACTIONS = [
  { key: "view", label: "Voir" },
  { key: "create", label: "Créer" },
  { key: "edit", label: "Modifier" },
  { key: "validate", label: "Valider" },
  { key: "delete", label: "Supprimer" },
  { key: "export", label: "Exporter" },
] as const;

export const ACTION_LABEL: Record<string, string> = {
  create: "Création", update: "Modification", delete: "Suppression",
  suspend: "Suspension", reactivate: "Réactivation", deactivate: "Désactivation",
  validate: "Validation", cancel: "Annulation", close: "Clôture",
  login: "Connexion", login_failed: "Échec de connexion",
  reset_password: "Réinit. mot de passe",
};

export const SCOPE_LABEL: Record<string, string> = { COMPANY: "Consolidé", AGENCY: "Agence", all: "Consolidé", agency: "Agence" };

/** Nom affiché d'un poste : le directeur général est le compte « administrateur ». */
export const postLabel = (name: string) => (name === "Directeur général" ? "Administrateur (directeur général)" : name);
