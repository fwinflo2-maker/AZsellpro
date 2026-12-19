// Secteurs d'activité proposés à la première connexion : chacun crée un plan
// de catégories d'articles de départ et suggère un modèle de documents.
// Fichier PUR (utilisé par l'assistant client et l'action serveur).

export interface OnboardingSector {
  id: string;
  label: string;
  hint: string;
  /** Modèle de documents suggéré (`pdf-templates.ts`). */
  template: string;
  categories: string[];
}

export const ONBOARDING_SECTORS: OnboardingSector[] = [
  { id: "commerce", label: "Commerce général", hint: "Boutique, supérette, import-export", template: "signature",
    categories: ["Alimentation", "Boissons", "Hygiène & entretien", "Ménager", "Divers"] },
  { id: "quincaillerie", label: "Quincaillerie & BTP", hint: "Matériaux, outillage, plomberie", template: "terracotta",
    categories: ["Ciment & agrégats", "Fer & acier", "Plomberie", "Électricité", "Peinture", "Outillage", "Quincaillerie"] },
  { id: "pharmacie", label: "Pharmacie & santé", hint: "Officine, parapharmacie, matériel médical", template: "emeraude",
    categories: ["Médicaments", "Parapharmacie", "Hygiène", "Matériel médical", "Bébé & maman"] },
  { id: "alimentation", label: "Alimentation & boissons", hint: "Grossiste, dépôt, épicerie", template: "emeraude",
    categories: ["Céréales & farines", "Huiles", "Conserves", "Boissons", "Produits frais", "Surgelés"] },
  { id: "electronique", label: "Électronique & téléphonie", hint: "Téléphones, informatique, accessoires", template: "royal",
    categories: ["Téléphones", "Accessoires", "Informatique", "Audio & TV", "Électroménager", "Pièces détachées"] },
  { id: "mode", label: "Mode & beauté", hint: "Prêt-à-porter, cosmétiques, pagnes", template: "ivoire",
    categories: ["Vêtements femme", "Vêtements homme", "Enfants", "Chaussures", "Pagnes & tissus", "Cosmétiques", "Accessoires"] },
  { id: "auto", label: "Pièces auto & moto", hint: "Pièces, lubrifiants, pneumatiques", template: "marine",
    categories: ["Moteur", "Freinage", "Lubrifiants", "Pneumatiques", "Électricité auto", "Carrosserie"] },
  { id: "services", label: "Services & conseil", hint: "Prestations, maintenance, formation", template: "cabinet",
    categories: ["Prestations", "Maintenance", "Formation", "Abonnements"] },
  { id: "autre", label: "Autre activité", hint: "Je créerai mes catégories moi-même", template: "signature",
    categories: [] },
];
