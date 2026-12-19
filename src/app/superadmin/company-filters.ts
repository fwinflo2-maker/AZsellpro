import type { CompanyOverview } from "@/lib/superadmin-overview";

export type CompanyFilter = "toutes" | "actives" | "configurer" | "inactives" | "abonnement" | "suspendues";

/** Filtres de la liste des entreprises (module neutre : utilisé côté serveur et côté client). */
export const COMPANY_FILTERS: { key: CompanyFilter; label: string; match: (c: CompanyOverview) => boolean }[] = [
  { key: "toutes", label: "Toutes", match: () => true },
  { key: "actives", label: "Actives", match: (c) => c.isActive && !c.setupPending },
  { key: "configurer", label: "À configurer", match: (c) => c.setupPending },
  { key: "inactives", label: "Sans connexion 30 j", match: (c) => c.idle },
  { key: "abonnement", label: "Abonnement à renouveler", match: (c) => c.subscriptionState === "soon" || c.subscriptionState === "expired" },
  { key: "suspendues", label: "Suspendues", match: (c) => !c.isActive },
];
