// ─── Gabarits DSF SYSCOHADA révisé — DONNÉES, jamais codées en dur ──────────
// Ces structures décrivent les états financiers annuels (bilan, compte de
// résultat, tableau des flux de trésorerie, notes annexes, fiches
// d'identification). Elles sont chargées en base (table dsf_templates,
// versionnées) pour suivre les évolutions de la réglementation.
//
// Référence : Acte uniforme OHADA (AUDCIF, 2017) — système normal.
// Codes de postes alignés sur les références officielles du modèle de liasse
// (AA…BZ actif, CA…DZ passif, soldes intermédiaires XA…XH du CR).
//
// ⚠️ ATTENTION : gabarits et règles de calcul à faire valider par un
// expert-comptable avant toute utilisation réelle (page « Validation »).

export const DSF_TEMPLATE_VERSION = "syscohada-2017b";

export type DsfSheetKey =
  | "BILAN_ACTIF"
  | "BILAN_PASSIF"
  | "COMPTE_RESULTAT"
  | "TRESORERIE"
  | "NOTES"
  | "FICHES";

/**
 * Item d'un état :
 * - ni sumOf ni computed → poste alimenté par la table de correspondance ;
 * - sumOf → sous-total (somme des codes listés) ;
 * - less → montants soustraits du sous-total ;
 * - computed → valeur injectée par le moteur (résultat, trésorerie).
 */
export interface DsfItemDef {
  code: string;
  label: string;
  sumOf?: string[];
  less?: string[];
  computed?: "RESULTAT_BENEFICE" | "TRESORERIE_OUV" | "TRESORERIE_FIN";
  /** Niveau d'affichage (1 = titre de section implicite géré par la section). */
  bold?: boolean;
}

export interface DsfSectionDef {
  title: string;
  items: DsfItemDef[];
}

export interface DsfSheetDef {
  key: Exclude<DsfSheetKey, "NOTES" | "FICHES">;
  title: string;
  version: string;
  /** Mention affichée sur l'état (rappel de validation expert). */
  disclaimer?: string;
  sections: DsfSectionDef[];
}

export interface DsfNoteDef {
  ref: string;
  title: string;
  /** Aide de rédaction pour l'utilisateur. */
  hint: string;
}

export interface DsfFicheField {
  key: string;
  label: string;
}

// ─── Bilan — Actif (références officielles AA…BZ) ───────────────────────────

const BILAN_ACTIF: DsfSheetDef = {
  key: "BILAN_ACTIF",
  title: "Bilan — Actif",
  version: DSF_TEMPLATE_VERSION,
  disclaimer: "Gabarit SYSCOHADA révisé (système normal) — à valider par un expert-comptable.",
  sections: [
    {
      title: "Actif immobilisé",
      items: [
        { code: "CH_IMM", label: "Charges immobilisées" },
        { code: "IMM_INC", label: "Immobilisations incorporelles" },
        { code: "IMM_COR", label: "Immobilisations corporelles" },
        { code: "IMM_FIN", label: "Immobilisations financières" },
        { code: "AMORT", label: "Amortissements et dépréciations des immobilisations" },
        { code: "TOT_AI", label: "Total actif immobilisé", sumOf: ["CH_IMM", "IMM_INC", "IMM_COR", "IMM_FIN", "AMORT"], bold: true },
      ],
    },
    {
      title: "Actif circulant",
      items: [
        { code: "HAO_A", label: "Actif circulant HAO" },
        { code: "STK", label: "Stocks et en-cours" },
        { code: "STK_DEP", label: "Dépréciations des stocks et en-cours" },
        { code: "F_DEB", label: "Fournisseurs débiteurs" },
        { code: "CLI", label: "Clients" },
        { code: "AUT_CRE", label: "Autres créances" },
        { code: "TOT_AC", label: "Total actif circulant", sumOf: ["HAO_A", "STK", "STK_DEP", "F_DEB", "CLI", "AUT_CRE"], bold: true },
      ],
    },
    {
      title: "Trésorerie-actif",
      items: [
        { code: "VCT", label: "Titres de placement" },
        { code: "VAC", label: "Valeurs à encaisser" },
        { code: "DISP", label: "Banques, chèques postaux, caisse et assimilés" },
        { code: "TRS", label: "Total trésorerie-actif", sumOf: ["VCT", "VAC", "DISP"], bold: true },
      ],
    },
    {
      title: "Écart de conversion",
      items: [
        { code: "ECART_A", label: "Écart de conversion-actif" },
      ],
    },
    {
      title: "Total général",
      items: [
        { code: "TA", label: "TOTAL ACTIF", sumOf: ["TOT_AI", "TOT_AC", "TRS", "ECART_A"], bold: true },
      ],
    },
  ],
};

// ─── Bilan — Passif (références officielles CA…DZ) ──────────────────────────

const BILAN_PASSIF: DsfSheetDef = {
  key: "BILAN_PASSIF",
  title: "Bilan — Passif",
  version: DSF_TEMPLATE_VERSION,
  disclaimer: "Gabarit SYSCOHADA révisé (système normal) — à valider par un expert-comptable.",
  sections: [
    {
      title: "Ressources propres et assimilées",
      items: [
        { code: "CAP", label: "Capital" },
        { code: "RESER", label: "Primes et réserves" },
        { code: "RAN", label: "Report à nouveau (créditeur)" },
        { code: "SUBV_I", label: "Subventions d'investissement" },
        { code: "PROV_R", label: "Provisions réglementées" },
        { code: "RES", label: "Résultat net de l'exercice (bénéfice + / perte −)", computed: "RESULTAT_BENEFICE" },
        { code: "TOT_RP", label: "Total ressources propres et assimilées", sumOf: ["CAP", "RESER", "RAN", "SUBV_I", "PROV_R", "RES"], bold: true },
      ],
    },
    {
      title: "Dettes financières et ressources assimilées",
      items: [
        { code: "EMP", label: "Emprunts et dettes assimilées" },
        { code: "AUT_DF", label: "Autres dettes financières" },
        { code: "PROV_RF", label: "Provisions pour risques et charges" },
        { code: "TOT_DF", label: "Total dettes financières et ressources assimilées", sumOf: ["EMP", "AUT_DF", "PROV_RF"], bold: true },
      ],
    },
    {
      title: "Ressources stables",
      items: [
        { code: "TOT_RS", label: "TOTAL RESSOURCES STABLES", sumOf: ["TOT_RP", "TOT_DF"], bold: true },
      ],
    },
    {
      title: "Passif circulant",
      items: [
        { code: "HAO_D", label: "Dettes circulantes HAO" },
        { code: "CLI_REC", label: "Clients, avances reçues" },
        { code: "FRS", label: "Fournisseurs d'exploitation" },
        { code: "FIS", label: "Dettes fiscales et sociales" },
        { code: "AUT_DET", label: "Autres dettes et provisions pour risques à court terme" },
        { code: "TOT_PC", label: "Total passif circulant", sumOf: ["HAO_D", "CLI_REC", "FRS", "FIS", "AUT_DET"], bold: true },
      ],
    },
    {
      title: "Trésorerie-passif",
      items: [
        { code: "TRP", label: "Trésorerie-passif (crédits de trésorerie)" },
      ],
    },
    {
      title: "Écart de conversion",
      items: [
        { code: "ECART_P", label: "Écart de conversion-passif" },
      ],
    },
    {
      title: "Total général",
      items: [
        { code: "TP", label: "TOTAL PASSIF", sumOf: ["TOT_RS", "TOT_PC", "TRP", "ECART_P"], bold: true },
      ],
    },
  ],
};

// ─── Compte de résultat (soldes intermédiaires de gestion en cascade) ───────
// Cascade officielle : marge commerciale → valeur ajoutée → excédent brut
// d'exploitation → résultat d'exploitation → résultat financier → résultat
// des activités ordinaires → résultat HAO → résultat net.
// Convention : produits et charges sont affichés en montant positif ;
// les variations de stocks et les comptes 8 de nature crédit utilisent
// sign = -1 dans la table de correspondance.

const COMPTE_RESULTAT: DsfSheetDef = {
  key: "COMPTE_RESULTAT",
  title: "Compte de résultat",
  version: DSF_TEMPLATE_VERSION,
  disclaimer: "Gabarit SYSCOHADA révisé (système normal) — à valider par un expert-comptable.",
  sections: [
    {
      title: "Activité d'exploitation — marchandises",
      items: [
        { code: "VTE", label: "Ventes de marchandises" },
        { code: "ACH_M", label: "Achats de marchandises" },
        { code: "VAR_SM", label: "Variation des stocks de marchandises" },
        { code: "MC", label: "Marge commerciale", sumOf: ["VTE"], less: ["ACH_M", "VAR_SM"], bold: true },
      ],
    },
    {
      title: "Activité d'exploitation — produits",
      items: [
        { code: "VPROD", label: "Ventes de produits fabriqués" },
        { code: "TSERV", label: "Travaux, services vendus" },
        { code: "PAC", label: "Produits accessoires" },
        { code: "CA", label: "Chiffre d'affaires", sumOf: ["VTE", "VPROD", "TSERV", "PAC"], bold: true },
        { code: "PSTK", label: "Production stockée (ou déstockage)" },
        { code: "PIMM", label: "Production immobilisée" },
        { code: "SUBV", label: "Subventions d'exploitation" },
        { code: "PAUT", label: "Autres produits d'exploitation" },
        { code: "TRANSF", label: "Transferts de charges d'exploitation" },
      ],
    },
    {
      title: "Charges d'exploitation",
      items: [
        { code: "ACH_MP", label: "Achats de matières premières et fournitures liées" },
        { code: "VAR_SMP", label: "Variation des stocks de matières premières" },
        { code: "AUT_ACH", label: "Autres achats et variations de stocks" },
        { code: "TRANSP", label: "Transports" },
        { code: "SERV", label: "Services extérieurs" },
        { code: "TAXE", label: "Impôts et taxes" },
        { code: "AUT_CH", label: "Autres charges d'exploitation" },
      ],
    },
    {
      title: "Résultats intermédiaires",
      items: [
        { code: "VA", label: "Valeur ajoutée", sumOf: ["CA", "PSTK", "PIMM", "SUBV", "PAUT", "TRANSF"], less: ["ACH_M", "VAR_SM", "ACH_MP", "VAR_SMP", "AUT_ACH", "TRANSP", "SERV", "TAXE", "AUT_CH"], bold: true },
        { code: "PER", label: "Charges de personnel" },
        { code: "EBE", label: "Excédent brut d'exploitation", sumOf: ["VA"], less: ["PER"], bold: true },
        { code: "REPR", label: "Reprises d'amortissements, provisions et dépréciations" },
        { code: "DOT", label: "Dotations aux amortissements, provisions et dépréciations" },
        { code: "REXP", label: "Résultat d'exploitation", sumOf: ["EBE", "REPR"], less: ["DOT"], bold: true },
      ],
    },
    {
      title: "Activités financières",
      items: [
        { code: "PFIN", label: "Revenus financiers et assimilés" },
        { code: "REPR_FIN", label: "Reprises de provisions financières" },
        { code: "TFIN", label: "Transferts de charges financières" },
        { code: "CFIN", label: "Frais financiers et charges assimilées" },
        { code: "RFIN", label: "Résultat financier", sumOf: ["PFIN", "REPR_FIN", "TFIN"], less: ["CFIN"], bold: true },
        { code: "RAO", label: "Résultat des activités ordinaires", sumOf: ["REXP", "RFIN"], bold: true },
      ],
    },
    {
      title: "Hors activités ordinaires (HAO)",
      items: [
        { code: "HAO_CES", label: "Produits des cessions d'immobilisations" },
        { code: "HAO_PROD", label: "Autres produits HAO" },
        { code: "HAO_REPR", label: "Reprises HAO" },
        { code: "SUBV_EQ", label: "Subventions d'équilibre" },
        { code: "HAO_VAL", label: "Valeurs comptables des cessions d'immobilisations" },
        { code: "HAO_CHG", label: "Autres charges HAO" },
        { code: "HAO_DOT", label: "Dotations HAO" },
        { code: "RHAO", label: "Résultat HAO", sumOf: ["HAO_CES", "HAO_PROD", "HAO_REPR", "SUBV_EQ"], less: ["HAO_VAL", "HAO_CHG", "HAO_DOT"], bold: true },
        { code: "PARTIC", label: "Participation des travailleurs" },
        { code: "IMP", label: "Impôt sur le résultat" },
      ],
    },
    {
      title: "Résultat net",
      items: [
        { code: "RNET", label: "RÉSULTAT NET DE L'EXERCICE", sumOf: ["RAO", "RHAO"], less: ["PARTIC", "IMP"], bold: true },
      ],
    },
  ],
};

// ─── Tableau des flux de trésorerie ─────────────────────────────────────────
// Présentation officielle : trésorerie nette d'ouverture, flux des activités
// opérationnelles, d'investissement, des capitaux propres et des capitaux
// étrangers, trésorerie nette de clôture. Le moteur ventile les mouvements
// de trésorerie (classe 5) par compte de contrepartie.

const TRESORERIE: DsfSheetDef = {
  key: "TRESORERIE",
  title: "Tableau des flux de trésorerie",
  version: DSF_TEMPLATE_VERSION,
  disclaimer:
    "Flux ventilés par le compte de contrepartie (approximation de la méthode directe) ; le TFT officiel privilégie la méthode indirecte. À valider par un expert-comptable.",
  sections: [
    {
      title: "Trésorerie",
      items: [
        { code: "TRS_OUV", label: "Trésorerie nette au début de l'exercice", computed: "TRESORERIE_OUV", bold: true },
      ],
    },
    {
      title: "Flux de trésorerie",
      items: [
        { code: "F_EXP", label: "Flux des activités opérationnelles" },
        { code: "F_INV", label: "Flux des activités d'investissement" },
        { code: "F_FIN", label: "Flux des capitaux propres et des capitaux étrangers" },
      ],
    },
    {
      title: "Variation et clôture",
      items: [
        { code: "VAR", label: "Variation de trésorerie nette", sumOf: ["F_EXP", "F_INV", "F_FIN"], bold: true },
        { code: "TRS_FIN", label: "Trésorerie nette à la fin de l'exercice", computed: "TRESORERIE_FIN", bold: true },
      ],
    },
  ],
};

export const DSF_SHEETS: DsfSheetDef[] = [BILAN_ACTIF, BILAN_PASSIF, COMPTE_RESULTAT, TRESORERIE];

// ─── Notes annexes — liste officielle paramétrable ───────────────────────────
// Numérotation officielle SYSCOHADA révisé (système normal, ~36 notes selon
// les États membres). Entièrement configurable en base (table dsf_notes).

export const DSF_NOTES_CATALOG: DsfNoteDef[] = [
  { ref: "NOTE-1", title: "Dettes garanties par des sûretés réelles, engagements financiers et contributions volontaires en nature", hint: "Engagements donnés et reçus, hypothèques, nantissements, gages, avals, cautions." },
  { ref: "NOTE-2", title: "Informations obligatoires", hint: "Renseignement sur l'entité : dénomination, adresse, exercice, forme juridique." },
  { ref: "NOTE-3A", title: "Immobilisations brutes", hint: "État des immobilisations par catégorie : incorporelles, corporelles, financières." },
  { ref: "NOTE-3B", title: "Biens pris en location-acquisition", hint: "Matériel en location-acquisition / crédit-bail : redevances et valeur de rachat." },
  { ref: "NOTE-3C", title: "Immobilisations : amortissements et dépréciations", hint: "Tableau des mouvements : ouverture, dotations, reprises, cessions, clôture." },
  { ref: "NOTE-3D", title: "Immobilisations : plus-values et moins-values de cession", hint: "Résultat des cessions d'immobilisations de l'exercice." },
  { ref: "NOTE-3E", title: "Informations sur les réévaluations effectuées", hint: "Réévaluations libres ou légales : écart, destination." },
  { ref: "NOTE-4", title: "Immobilisations financières", hint: "Titres de participation, prêts, créances, dépôts et cautionnements, intérêts courus." },
  { ref: "NOTE-5", title: "Actif circulant et dettes circulantes HAO", hint: "Charges HAO à payer, produits HAO à recevoir." },
  { ref: "NOTE-6", title: "Stocks et en-cours", hint: "Composition, méthode de valorisation (CMP…), provisions pour dépréciation." },
  { ref: "NOTE-7", title: "Clients", hint: "Créances clients par échéance, clients douteux, provisions." },
  { ref: "NOTE-8", title: "Autres créances", hint: "État des créances diverses par nature et échéance." },
  { ref: "NOTE-9", title: "Titres de placement", hint: "Valeurs mobilières de placement : nature, valeur brute et nette." },
  { ref: "NOTE-10", title: "Valeurs à encaisser", hint: "Effets à recevoir, chèques, cartes : ventilation par échéance." },
  { ref: "NOTE-11", title: "Disponibilités", hint: "Banques, caisse, régies : soldes par compte et par devise." },
  { ref: "NOTE-12", title: "Écarts de conversion et transferts de charges", hint: "Écarts de conversion actif/passif, transferts de charges d'exploitation et financières." },
  { ref: "NOTE-13", title: "Capital : valeur nominale des actions ou parts", hint: "Capital souscrit, appelé, versé ; actions propres." },
  { ref: "NOTE-14", title: "Primes et réserves", hint: "Primes d'émission, réserves obligatoires et facultatives, affectation." },
  { ref: "NOTE-15", title: "Autres capitaux propres", hint: "Report à nouveau, subventions d'investissement, provisions réglementées." },
  { ref: "NOTE-16A", title: "Dettes financières et ressources assimilées", hint: "Emprunts obligataires, emprunts établissements de crédit, autres dettes financières : taux, échéances, garanties." },
  { ref: "NOTE-16B", title: "Engagements de retraite et avantages assimilés", hint: "Méthode actuarielle : passif social, dotation, révision." },
  { ref: "NOTE-16C", title: "Actifs et passifs éventuels", hint: "Engagements hors bilan non comptabilisés : cautions, avals, litiges." },
  { ref: "NOTE-17", title: "Fournisseurs d'exploitation", hint: "Dettes fournisseurs par échéance et par devise." },
  { ref: "NOTE-18", title: "Dettes fiscales et sociales", hint: "État : TVA, autres impôts ; personnel : rémunérations dues, charges sociales." },
  { ref: "NOTE-19", title: "Autres dettes et provisions pour risques à court terme", hint: "Dettes diverses, provisions pour risques et charges à court terme." },
  { ref: "NOTE-20", title: "Banques, crédits d'escompte et de trésorerie", hint: "Découverts, crédits d'escompte, crédits de trésorerie : montants et conditions." },
  { ref: "NOTE-21", title: "Chiffre d'affaires et autres produits", hint: "Détail du chiffre d'affaires et des autres produits d'exploitation." },
  { ref: "NOTE-22", title: "Achats", hint: "Achats de marchandises et matières : montants, variations de stocks." },
  { ref: "NOTE-23", title: "Transports", hint: "Détail des charges de transport de l'exercice." },
  { ref: "NOTE-24", title: "Services extérieurs", hint: "Détail des services extérieurs A et B." },
  { ref: "NOTE-25", title: "Impôts et taxes", hint: "Détail des impôts et taxes d'exploitation." },
  { ref: "NOTE-26", title: "Autres charges", hint: "Détail des autres charges d'exploitation." },
  { ref: "NOTE-27A", title: "Charges de personnel", hint: "Rémunérations, charges sociales, autres charges de personnel." },
  { ref: "NOTE-27B", title: "Effectifs, masse salariale et personnel extérieur", hint: "Effectif moyen, masse salariale, intérim et sous-traitance." },
  { ref: "NOTE-28", title: "Provisions et dépréciations inscrites au bilan", hint: "Tableau des mouvements par nature : ouverture, dotations, reprises, clôture." },
  { ref: "NOTE-29", title: "Charges et revenus financiers", hint: "Intérêts, escomptes, pertes et gains de change, dotations financières." },
  { ref: "NOTE-30", title: "Charges et produits HAO", hint: "Détail des charges et produits hors activités ordinaires : cessions, restructuration, liquidation." },
  { ref: "NOTE-31", title: "Participation des travailleurs et impôt sur le résultat", hint: "Participation, impôt sur le résultat : calcul et montant." },
  { ref: "NOTE-32", title: "Événements postérieurs à la clôture", hint: "Faits significatifs survenus après la date de clôture." },
  { ref: "NOTE-33", title: "Règles et méthodes comptables", hint: "Référentiel appliqué, principes, changements de méthodes ou d'estimations." },
  { ref: "NOTE-34", title: "Parties liées", hint: "Transactions avec les sociétés du groupe, dirigeants et parties liées." },
  { ref: "NOTE-35", title: "Autres informations", hint: "Informations complémentaires non couvertes par les notes précédentes." },
];

// ─── Fiches d'identification et page de garde ───────────────────────────────

export const DSF_FICHES_FIELDS: DsfFicheField[] = [
  { key: "name", label: "Raison sociale" },
  { key: "legalForm", label: "Forme juridique" },
  { key: "shareCapital", label: "Capital social" },
  { key: "taxId", label: "N° contribuable" },
  { key: "rccm", label: "RCCM" },
  { key: "address", label: "Adresse du siège" },
  { key: "phone", label: "Téléphone" },
  { key: "email", label: "Email" },
];

// ─── Correspondances par défaut ─────────────────────────────────────────────
// Préfixes de comptes OHADA → poste de chaque état. accountCode = préfixe ;
// le préfixe le plus long gagne ; "EXCL" exclut le compte de l'état.
//
// Règle de routage (classes 4 et 5) : un compte de tiers ou de trésorerie
// n'alimente une feuille que du côté naturel de son solde — débit → actif,
// crédit → passif. On peut donc mapper le même préfixe sur les deux feuilles
// (ex. « 4 » → AUT_CRE / AUT_DET) : chaque solde rejoint le bon côté.
// sign = -1 sert aux comptes de nature crédit du CR (classe 8 produits).

export interface DsfDefaultMapping {
  accountCode: string;
  sheet: DsfSheetKey;
  poste: string;
  sign?: 1 | -1;
  note?: string;
}

export const DSF_DEFAULT_MAPPINGS: DsfDefaultMapping[] = [
  // ══ BILAN ACTIF ════════════════════════════════════════════════════════
  // Actif immobilisé : 20 charges immobilisées, 21 incorporelles,
  // 22-25 corporelles, 26-27 financières, 28-29 amortissements/dépréciations.
  { accountCode: "20", sheet: "BILAN_ACTIF", poste: "CH_IMM" },
  { accountCode: "21", sheet: "BILAN_ACTIF", poste: "IMM_INC" },
  { accountCode: "22", sheet: "BILAN_ACTIF", poste: "IMM_COR" },
  { accountCode: "23", sheet: "BILAN_ACTIF", poste: "IMM_COR" },
  { accountCode: "24", sheet: "BILAN_ACTIF", poste: "IMM_COR" },
  { accountCode: "25", sheet: "BILAN_ACTIF", poste: "IMM_COR" },
  { accountCode: "26", sheet: "BILAN_ACTIF", poste: "IMM_FIN" },
  { accountCode: "27", sheet: "BILAN_ACTIF", poste: "IMM_FIN" },
  { accountCode: "28", sheet: "BILAN_ACTIF", poste: "AMORT", note: "Soldes créditeurs → déduction automatique" },
  { accountCode: "29", sheet: "BILAN_ACTIF", poste: "AMORT" },

  // Actif circulant : 3x stocks (39 = dépréciations, solde créditeur),
  // 485 actif circulant HAO, 4x tiers (débit = créance).
  { accountCode: "3", sheet: "BILAN_ACTIF", poste: "STK" },
  { accountCode: "39", sheet: "BILAN_ACTIF", poste: "STK_DEP", note: "Provisions pour dépréciation des stocks" },
  { accountCode: "485", sheet: "BILAN_ACTIF", poste: "HAO_A" },
  { accountCode: "40", sheet: "BILAN_ACTIF", poste: "F_DEB", note: "Fournisseurs à solde débiteur (comptes auxiliaires 401xxxx → 409)" },
  { accountCode: "409", sheet: "BILAN_ACTIF", poste: "F_DEB", note: "Fournisseurs débiteurs" },
  { accountCode: "41", sheet: "BILAN_ACTIF", poste: "CLI" },
  { accountCode: "419", sheet: "BILAN_ACTIF", poste: "EXCL", note: "Clients créditeurs = passif" },
  { accountCode: "4", sheet: "BILAN_ACTIF", poste: "AUT_CRE", note: "Autres créances (soldes débiteurs des comptes de tiers)" },

  // Trésorerie-actif : 50 titres de placement, 51 valeurs à encaisser,
  // 52-59 banques, chèques postaux, caisse.
  { accountCode: "50", sheet: "BILAN_ACTIF", poste: "VCT" },
  { accountCode: "51", sheet: "BILAN_ACTIF", poste: "VAC" },
  { accountCode: "5", sheet: "BILAN_ACTIF", poste: "DISP", note: "Soldes débiteurs uniquement (crédits → passif)" },

  // Appels de fonds non libérés (comptes de capital débiteurs).
  { accountCode: "109", sheet: "BILAN_ACTIF", poste: "AUT_CRE", note: "Capital souscrit non appelé" },

  // ══ BILAN PASSIF ═══════════════════════════════════════════════════════
  // Capitaux propres : 10 capital, 11 réserves, 12 report à nouveau,
  // 13 résultat (EXCL : résultat calculé par le moteur), 14 subventions
  // d'investissement, 15 provisions réglementées.
  { accountCode: "10", sheet: "BILAN_PASSIF", poste: "CAP" },
  { accountCode: "11", sheet: "BILAN_PASSIF", poste: "RESER" },
  { accountCode: "12", sheet: "BILAN_PASSIF", poste: "RAN", note: "Report à nouveau débiteur = montant négatif" },
  { accountCode: "13", sheet: "BILAN_PASSIF", poste: "EXCL", note: "Résultat net calculé par le moteur — ne pas imputer manuellement" },
  { accountCode: "14", sheet: "BILAN_PASSIF", poste: "SUBV_I" },
  { accountCode: "15", sheet: "BILAN_PASSIF", poste: "PROV_R" },

  // Dettes financières : 16-17 emprunts, 18 autres dettes financières,
  // 19 provisions pour risques et charges.
  { accountCode: "16", sheet: "BILAN_PASSIF", poste: "EMP" },
  { accountCode: "17", sheet: "BILAN_PASSIF", poste: "EMP" },
  { accountCode: "18", sheet: "BILAN_PASSIF", poste: "AUT_DF" },
  { accountCode: "19", sheet: "BILAN_PASSIF", poste: "PROV_RF" },

  // Passif circulant : 4x tiers (crédit = dette), 484/499 HAO.
  { accountCode: "4", sheet: "BILAN_PASSIF", poste: "AUT_DET", note: "Autres dettes (soldes créditeurs des comptes de tiers)" },
  { accountCode: "40", sheet: "BILAN_PASSIF", poste: "FRS" },
  { accountCode: "409", sheet: "BILAN_PASSIF", poste: "FRS", note: "Fournisseurs (solde créditeur)" },
  { accountCode: "41", sheet: "BILAN_PASSIF", poste: "CLI_REC", note: "Clients à solde créditeur (comptes auxiliaires 411xxxx → 419)" },
  { accountCode: "419", sheet: "BILAN_PASSIF", poste: "CLI_REC" },
  { accountCode: "42", sheet: "BILAN_PASSIF", poste: "FIS" },
  { accountCode: "43", sheet: "BILAN_PASSIF", poste: "FIS" },
  { accountCode: "44", sheet: "BILAN_PASSIF", poste: "FIS" },
  { accountCode: "484", sheet: "BILAN_PASSIF", poste: "HAO_D" },
  { accountCode: "499", sheet: "BILAN_PASSIF", poste: "AUT_DET" },

  // Trésorerie-passif : soldes créditeurs des comptes de trésorerie
  // (découverts, crédits de trésorerie) — routés automatiquement par signe.
  { accountCode: "5", sheet: "BILAN_PASSIF", poste: "TRP", note: "Crédits de trésorerie (soldes créditeurs)" },

  // Classes sans contrepartie au bilan (évite les avertissements).
  { accountCode: "2", sheet: "BILAN_PASSIF", poste: "EXCL" },
  { accountCode: "3", sheet: "BILAN_PASSIF", poste: "EXCL" },
  { accountCode: "6", sheet: "BILAN_PASSIF", poste: "EXCL" },
  { accountCode: "7", sheet: "BILAN_PASSIF", poste: "EXCL" },
  { accountCode: "8", sheet: "BILAN_PASSIF", poste: "EXCL" },
  { accountCode: "1", sheet: "BILAN_ACTIF", poste: "EXCL", note: "Capitaux propres et dettes = passif" },
  { accountCode: "6", sheet: "BILAN_ACTIF", poste: "EXCL" },
  { accountCode: "7", sheet: "BILAN_ACTIF", poste: "EXCL" },
  { accountCode: "8", sheet: "BILAN_ACTIF", poste: "EXCL" },

  // ══ COMPTE DE RÉSULTAT ══════════════════════════════════════════════════
  // Classe 7 = produits (solde créditeur → montant positif automatique),
  // classes 6 et 8-débit = charges. Les comptes 8 de nature crédit
  // (82, 84, 86, 88) utilisent sign = -1.
  //
  // Ventes et achats de marchandises.
  { accountCode: "701", sheet: "COMPTE_RESULTAT", poste: "VTE" },
  { accountCode: "709", sheet: "COMPTE_RESULTAT", poste: "VTE", note: "RRV sur ventes — solde débiteur, réduit les ventes" },
  { accountCode: "601", sheet: "COMPTE_RESULTAT", poste: "ACH_M" },
  { accountCode: "609", sheet: "COMPTE_RESULTAT", poste: "ACH_M", note: "RRV obtenus — solde créditeur, réduit les achats" },
  { accountCode: "6031", sheet: "COMPTE_RESULTAT", poste: "VAR_SM", note: "Variation stocks marchandises — signée" },

  // Autres produits d'exploitation (71 subventions, 72 production
  // immobilisée, 73 production stockée, 75 autres, 781 transferts).
  { accountCode: "71", sheet: "COMPTE_RESULTAT", poste: "SUBV" },
  { accountCode: "72", sheet: "COMPTE_RESULTAT", poste: "PIMM" },
  { accountCode: "73", sheet: "COMPTE_RESULTAT", poste: "PSTK" },
  { accountCode: "75", sheet: "COMPTE_RESULTAT", poste: "PAUT" },
  { accountCode: "781", sheet: "COMPTE_RESULTAT", poste: "TRANSF" },
  { accountCode: "702", sheet: "COMPTE_RESULTAT", poste: "VPROD" },
  { accountCode: "703", sheet: "COMPTE_RESULTAT", poste: "VPROD" },
  { accountCode: "704", sheet: "COMPTE_RESULTAT", poste: "VPROD" },
  { accountCode: "705", sheet: "COMPTE_RESULTAT", poste: "TSERV" },
  { accountCode: "706", sheet: "COMPTE_RESULTAT", poste: "TSERV" },
  { accountCode: "707", sheet: "COMPTE_RESULTAT", poste: "PAC" },
  { accountCode: "708", sheet: "COMPTE_RESULTAT", poste: "PAC" },

  // Charges d'exploitation.
  { accountCode: "602", sheet: "COMPTE_RESULTAT", poste: "ACH_MP" },
  { accountCode: "6032", sheet: "COMPTE_RESULTAT", poste: "VAR_SMP" },
  { accountCode: "604", sheet: "COMPTE_RESULTAT", poste: "AUT_ACH" },
  { accountCode: "605", sheet: "COMPTE_RESULTAT", poste: "AUT_ACH" },
  { accountCode: "608", sheet: "COMPTE_RESULTAT", poste: "AUT_ACH" },
  { accountCode: "6033", sheet: "COMPTE_RESULTAT", poste: "VAR_SMP", note: "Variations de stocks divers" },
  { accountCode: "61", sheet: "COMPTE_RESULTAT", poste: "TRANSP" },
  { accountCode: "62", sheet: "COMPTE_RESULTAT", poste: "SERV" },
  { accountCode: "63", sheet: "COMPTE_RESULTAT", poste: "SERV" },
  { accountCode: "64", sheet: "COMPTE_RESULTAT", poste: "TAXE" },
  { accountCode: "65", sheet: "COMPTE_RESULTAT", poste: "AUT_CH" },
  { accountCode: "66", sheet: "COMPTE_RESULTAT", poste: "PER" },
  { accountCode: "68", sheet: "COMPTE_RESULTAT", poste: "DOT" },
  { accountCode: "69", sheet: "COMPTE_RESULTAT", poste: "DOT", note: "Dotations aux provisions et dépréciations (SYSCOHADA révisé)" },

  // Reprises et produits financiers (classe 7, solde créditeur).
  // SYSCOHADA révisé : 78 = transferts de charges (781 exploitation,
  // 787 financiers) ; 79 = reprises (791/798/799 exploitation, 797 financières).
  { accountCode: "78", sheet: "COMPTE_RESULTAT", poste: "TRANSF" },
  { accountCode: "787", sheet: "COMPTE_RESULTAT", poste: "TFIN" },
  { accountCode: "788", sheet: "COMPTE_RESULTAT", poste: "TFIN" },
  { accountCode: "77", sheet: "COMPTE_RESULTAT", poste: "PFIN" },
  { accountCode: "779", sheet: "COMPTE_RESULTAT", poste: "REPR_FIN", note: "Reprises de charges provisionnées financières" },
  { accountCode: "79", sheet: "COMPTE_RESULTAT", poste: "REPR" },
  { accountCode: "797", sheet: "COMPTE_RESULTAT", poste: "REPR_FIN" },
  { accountCode: "67", sheet: "COMPTE_RESULTAT", poste: "CFIN" },
  { accountCode: "687", sheet: "COMPTE_RESULTAT", poste: "CFIN", note: "Dotations aux amortissements à caractère financier" },
  { accountCode: "697", sheet: "COMPTE_RESULTAT", poste: "CFIN", note: "Dotations aux provisions et dépréciations financières" },

  // Classe 8 — HAO, participation et impôt sur le résultat.
  // Comptes de charge (81, 83, 85, 87, 89) : sign normal.
  // Comptes de produit (82, 84, 86, 88) : sign = -1 (solde créditeur).
  { accountCode: "81", sheet: "COMPTE_RESULTAT", poste: "HAO_VAL", note: "Valeurs comptables des cessions" },
  { accountCode: "82", sheet: "COMPTE_RESULTAT", poste: "HAO_CES", sign: -1 },
  { accountCode: "83", sheet: "COMPTE_RESULTAT", poste: "HAO_CHG" },
  { accountCode: "84", sheet: "COMPTE_RESULTAT", poste: "HAO_PROD", sign: -1 },
  { accountCode: "85", sheet: "COMPTE_RESULTAT", poste: "HAO_DOT" },
  { accountCode: "86", sheet: "COMPTE_RESULTAT", poste: "HAO_REPR", sign: -1 },
  { accountCode: "87", sheet: "COMPTE_RESULTAT", poste: "PARTIC" },
  { accountCode: "88", sheet: "COMPTE_RESULTAT", poste: "SUBV_EQ", sign: -1 },
  { accountCode: "89", sheet: "COMPTE_RESULTAT", poste: "IMP", note: "Impôt sur le résultat" },

  // ══ FLUX DE TRÉSORERIE (contreparties) ════════════════════════════════════
  // Ventilation des mouvements de trésorerie par nature de contrepartie :
  // investissement = immobilisations (classe 2), financement = capitaux
  // propres et dettes (classes 1 et 16-19, déjà couverts par « 1 »),
  // exploitation = le reste (classes 3, 4, 6, 7, 8, 9).
  { accountCode: "2", sheet: "TRESORERIE", poste: "F_INV" },
  { accountCode: "1", sheet: "TRESORERIE", poste: "F_FIN" },
  { accountCode: "3", sheet: "TRESORERIE", poste: "F_EXP" },
  { accountCode: "4", sheet: "TRESORERIE", poste: "F_EXP" },
  { accountCode: "6", sheet: "TRESORERIE", poste: "F_EXP" },
  { accountCode: "7", sheet: "TRESORERIE", poste: "F_EXP" },
  { accountCode: "8", sheet: "TRESORERIE", poste: "F_EXP" },
  { accountCode: "9", sheet: "TRESORERIE", poste: "F_EXP" },
];
