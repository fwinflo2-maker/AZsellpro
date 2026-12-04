// Types et constantes des permissions — PROMPT MAÎTRE §5 + PROMPT A (droits fins).
// La source de vérité des droits est en base : tables `roles`, `role_permissions`,
// `special_rights`, `user_agencies`, `user_permission_overrides`,
// `special_right_overrides` (voir prisma/schema.prisma et src/lib/session-profile.ts).

/** Actions granulaires prevues par le prompt maitre §5. */
export const PERMISSION_ACTIONS = [
  "view", "create", "edit", "delete", "validate", "reject",
  "cancel", "export", "print", "close", "reopen",
] as const;
export type PermissionAction = (typeof PERMISSION_ACTIONS)[number];

/**
 * Modules de permissions. `tax` = fiscalité, `reports` = rapports,
 * `administration` = paramétrage (équivalents des modules TIERS/FISCALITE/
 * RAPPORTS/PARAMETRES du prompt A — conservés pour compatibilité des droits
 * existants). `tiers` et `immobilisations` sont les modules dédiés ajoutés.
 */
export type PermModule =
  | "sales" | "purchases" | "stock" | "cash" | "bank"
  | "accounting" | "pos" | "tax" | "reports" | "administration"
  | "tiers" | "immobilisations";

export const PERM_MODULES: PermModule[] = [
  "sales", "purchases", "stock", "cash", "bank",
  "accounting", "pos", "tax", "reports", "administration",
  "tiers", "immobilisations",
];

// ─── Droits spéciaux (PROMPT A §2) ───────────────────────────────────────────

export const SPECIAL_RIGHT_CODES = [
  "APPROVER_JUSQU_A",   // plafond d'approbation en montant (FCFA)
  "REMISE_MAX",         // remise maximale autorisée (pourcentage)
  "VOIR_MARGES",        // voir les marges
  "VOIR_PRIX_ACHAT",    // voir les prix d'achat
  "EXTOURNER_ECRITURE", // annuler ou extourner une écriture
  "CLOTURER_PERIODE",   // clôturer une période / un exercice
  "ROUVRIR_PERIODE",    // rouvrir une période clôturée
  "ANNULER_TICKET",     // annuler un ticket POS
] as const;
export type SpecialRightCode = (typeof SPECIAL_RIGHT_CODES)[number];

export function isSpecialRightCode(code: string): code is SpecialRightCode {
  return (SPECIAL_RIGHT_CODES as readonly string[]).includes(code);
}

/** Libellés FR des droits spéciaux (UI admin). */
export const SPECIAL_RIGHT_LABELS: Record<SpecialRightCode, { label: string; hasLimit: "amount" | "percent" | null; hint: string }> = {
  APPROVER_JUSQU_A:   { label: "Approuver jusqu'à",      hasLimit: "amount",  hint: "Plafond en FCFA — au-delà, une approbation de niveau supérieur est requise." },
  REMISE_MAX:         { label: "Remise maximale",        hasLimit: "percent", hint: "Pourcentage de remise maximal accordé sans validation." },
  VOIR_MARGES:        { label: "Voir les marges",        hasLimit: null,      hint: "Accès aux marges et à la valorisation des stocks." },
  VOIR_PRIX_ACHAT:    { label: "Voir les prix d'achat",  hasLimit: null,      hint: "Accès aux prix d'achat des articles et fournisseurs." },
  EXTOURNER_ECRITURE: { label: "Extourner une écriture", hasLimit: null,      hint: "Contre-passation d'une écriture comptable." },
  CLOTURER_PERIODE:   { label: "Clôturer une période",   hasLimit: null,      hint: "Clôture mensuelle et annuelle." },
  ROUVRIR_PERIODE:    { label: "Rouvrir une période",    hasLimit: null,      hint: "Réouverture contrôlée d'une période clôturée." },
  ANNULER_TICKET:     { label: "Annuler un ticket",      hasLimit: null,      hint: "Annulation d'un ticket de caisse après encaissement." },
};
