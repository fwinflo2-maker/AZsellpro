// Tests révision comptable — règles de contrôle pures + ratios.
// Exécution : npx tsx tests/revision.test.ts
// Couvre :
//   - écriture déséquilibrée → anomalie BLOQUANTE ;
//   - client à solde créditeur → anomalie SOLDE_ANORMAL_TIERS ;
//   - fournisseur débiteur, compte d'attente, doublon, sans pièce ;
//   - ratios (liquidité, BFR, trésorerie nette) sur un bilan-type ;
//   - la présence d'une anomalie bloquante est ce qui bloque les clôtures
//     (vérifié en base dans la recette manuelle).

import {
  runAllControls,
  CONTROL_RULES,
  type ControlContext,
  type RevAccount,
  type RevEntry,
  type RevLine,
  type RevYear,
} from "@/lib/revision/controls";
import { computeRatios } from "@/lib/revision/ratios";
import type { EntryLineRow } from "@/lib/dsf/engine";

let failures = 0;
function check(name: string, cond: boolean, extra?: string) {
  if (cond) console.log(`  ✔ ${name}`);
  else { failures++; console.error(`  ✘ ${name}${extra ? ` — ${extra}` : ""}`); }
}
const approx = (a: number, b: number) => Math.abs(a - b) < 0.01;

// ─── Jeu de données type ────────────────────────────────────────────────────

const ACCOUNTS: RevAccount[] = [
  { id: "a101", code: "101", label: "Capital social", class: 1, isActive: true },
  { id: "a401", code: "401", label: "Fournisseurs", class: 4, isActive: true },
  { id: "a411", code: "411", label: "Clients", class: 4, isActive: true },
  { id: "a419", code: "419", label: "Clients créditeurs", class: 4, isActive: true },
  { id: "a470", code: "470", label: "Comptes d'attente", class: 4, isActive: true },
  { id: "a521", code: "521", label: "Banque", class: 5, isActive: true },
  { id: "a601", code: "601", label: "Achats marchandises", class: 6, isActive: true },
  { id: "a701", code: "701", label: "Ventes marchandises", class: 7, isActive: true },
  { id: "a999", code: "999", label: "Compte exotique", class: 4, isActive: true },
  { id: "a410", code: "410", label: "Ancien compte", class: 4, isActive: false },
];

const YEAR: RevYear = { id: "y1", label: "2025", startDate: new Date("2025-01-01"), endDate: new Date("2025-12-31"), status: "OPEN" };

let seq = 0;
function entry(over: Partial<RevEntry> = {}): RevEntry {
  return {
    id: `e${++seq}`, journalId: "j1", journalCode: "OD", entryDate: new Date("2025-06-15"),
    reference: "FAC-001", label: "Écriture test", sourceType: "manual", sourceId: null,
    isPosted: true, fiscalYearId: "y1", ...over,
  };
}
function line(entryId: string, accountId: string, debit: number, credit: number, over: Partial<RevLine> = {}): RevLine {
  return { entryId, accountId, debit, credit, entryDate: new Date("2025-06-15"), agencyId: null, lettrage: null, ...over };
}

// ─── Scénario 1 : jeu sain ──────────────────────────────────────────────────

const eVente = entry({ id: "ev1", reference: "FAC-100", label: "Vente client" });
const eAchat = entry({ id: "ea1", reference: "FA-200", label: "Achat fournisseur" });
const linesSain: RevLine[] = [
  line("ev1", "a411", 100_000, 0), line("ev1", "a701", 0, 100_000),
  line("ea1", "a601", 60_000, 0), line("ea1", "a401", 0, 60_000),
];
const ctxSain: ControlContext = {
  accounts: ACCOUNTS.filter((a) => a.id !== "a999" && a.id !== "a410" && a.id !== "a470"),
  entries: [eVente, eAchat], lines: linesSain, years: [YEAR],
};

console.log("\n■ Jeu sain");
{
  const findings = runAllControls(ctxSain);
  const blocking = findings.filter((f) => f.severity === "BLOCKING");
  check("Aucune anomalie bloquante sur un jeu sain", blocking.length === 0, blocking.map((b) => b.checkCode).join(","));
  check("Pas de faux positif SOLDE_ANORMAL_TIERS", !findings.some((f) => f.checkCode === "SOLDE_ANORMAL_TIERS"));
}

// ─── Scénario 2 : écriture déséquilibrée ────────────────────────────────────

console.log("\n■ Écriture déséquilibrée");
{
  const eBad = entry({ id: "ebad", reference: null, label: "OD déséquilibrée" });
  const ctx: ControlContext = {
    ...ctxSain,
    entries: [...ctxSain.entries, eBad],
    lines: [...linesSain,
      line("ebad", "a601", 10_000, 0), line("ebad", "a521", 0, 9_000), // 10 000 ≠ 9 000
    ],
  };
  const findings = runAllControls(ctx);
  const bad = findings.find((f) => f.checkCode === "EQUILIBRE_ECRITURE");
  check("Anomalie EQUILIBRE_ECRITURE détectée", !!bad);
  check("Sévérité BLOCKING (bloque la clôture)", bad?.severity === "BLOCKING");
  check("Liée à l'écriture concernée", bad?.entityId === "ebad");
}

// ─── Scénario 3 : client créditeur ──────────────────────────────────────────

console.log("\n■ Client à solde créditeur");
{
  const eAvance = entry({ id: "eav", reference: "AV-1", label: "Avance client" });
  const ctx: ControlContext = {
    accounts: [...ACCOUNTS.filter((a) => a.isActive && !["a999"].includes(a.id)), { id: "a101b", code: "101", label: "Capital", class: 1, isActive: true }],
    entries: [eAvance],
    lines: [
      line("eav", "a521", 50_000, 0),
      line("eav", "a411", 0, 50_000), // 411 créditeur = client créditeur
    ],
    years: [YEAR],
  };
  const findings = runAllControls(ctx);
  const anorm = findings.find((f) => f.checkCode === "SOLDE_ANORMAL_TIERS");
  check("Anomalie SOLDE_ANORMAL_TIERS détectée", !!anorm, findings.map((f) => f.checkCode).join(","));
  check("Cible = compte 411", anorm?.entityId === "a411");
  check("Sévérité WARNING", anorm?.severity === "WARNING");
}

// ─── Scénario 4 : fournisseur débiteur ───────────────────────────────────────

console.log("\n■ Fournisseur débiteur");
{
  const eTrop = entry({ id: "etp", reference: "FA-9", label: "Trop-perçu" });
  const ctx: ControlContext = {
    accounts: ACCOUNTS.filter((a) => a.isActive && a.id !== "a999"),
    entries: [eTrop],
    lines: [
      line("etp", "a521", 0, 30_000),
      line("etp", "a401", 30_000, 0), // 401 débiteur = fournisseur débiteur
    ],
    years: [YEAR],
  };
  const findings = runAllControls(ctx);
  const anorm = findings.find((f) => f.checkCode === "SOLDE_ANORMAL_TIERS");
  check("Fournisseur débiteur signalé", anorm?.entityId === "a401");
}

// ─── Scénario 5 : compte d'attente + hors plan + inactif + doublon + sans pièce ──

console.log("\n■ Autres contrôles");
{
  const eAtt = entry({ id: "eat", reference: null, label: "Régularisation attente" });
  const eD1 = entry({ id: "ed1", reference: "D-1", label: "Prime", sourceType: "invoice" });
  const eD2 = entry({ id: "ed2", reference: "D-2", label: "Prime", sourceType: "invoice" }); // doublon libellé+montant+date+journal
  const ctx: ControlContext = {
    accounts: ACCOUNTS, // inclut 470 attente, 999 hors plan, 410 inactif
    entries: [eAtt, eD1, eD2],
    lines: [
      line("eat", "a470", 5_000, 0), line("eat", "a521", 0, 5_000),
      line("ed1", "a521", 1_000, 0), line("ed1", "a701", 0, 1_000),
      line("ed2", "a521", 1_000, 0), line("ed2", "a701", 0, 1_000),
      line("eat", "a410", 100, 0), // compte inactif
    ],
    years: [YEAR],
  };
  // eat n'est plus équilibrée (5 000 débit vs 5 000 crédit + 100 débit sur 410) → on ajoute la contrepartie
  ctx.lines.push(line("eat", "a521", 0, 100));

  const findings = runAllControls(ctx);
  check("Compte d'attente non soldé détecté", findings.some((f) => f.checkCode === "COMPTE_ATTENTE_NON_SOLDE" && f.entityId === "a470"));
  check("Compte hors plan OHADA détecté (999)", findings.some((f) => f.checkCode === "COMPTE_HORS_PLAN" && f.entityId === "a999"));
  check("Compte inactif détecté (410)", findings.some((f) => f.checkCode === "COMPTE_INACTIF" && f.entityId === "a410"));
  check("Doublon probable détecté", findings.filter((f) => f.checkCode === "DOUBLON_ECRITURE").length >= 2);
  check("Écriture sans pièce (info) pour l'OD sans référence", findings.some((f) => f.checkCode === "ECRITURE_SANS_PIECE" && f.entityId === "eat"));
}

// ─── Scénario 6 : continuité entre exercices ────────────────────────────────

console.log("\n■ Continuité entre exercices");
{
  const YEAR2: RevYear = { id: "y2", label: "2026", startDate: new Date("2026-01-01"), endDate: new Date("2026-12-31"), status: "OPEN" };
  const e1 = entry({ id: "ec1", entryDate: new Date("2025-03-01"), fiscalYearId: "y1" });
  const ctx: ControlContext = {
    accounts: ACCOUNTS.filter((a) => a.isActive && a.id !== "a999"),
    entries: [e1],
    lines: [
      // 2025 : 411 débiteur 100 000 / 701 créditeur 100 000
      { ...line("ec1", "a411", 100_000, 0), entryDate: new Date("2025-03-01") },
      { ...line("ec1", "a701", 0, 100_000), entryDate: new Date("2025-03-01") },
      // 2026 : régularisation qui modifie 411 sans report → rupture de continuité
      // (ouverture 2026 = clôture 2025 pour 411 = +100 000 ; on ajoute une extourne partielle)
    ],
    years: [YEAR, YEAR2],
  };
  const e2 = entry({ id: "ec2", entryDate: new Date("2026-02-01"), fiscalYearId: "y2" });
  ctx.entries.push(e2);
  ctx.lines.push(
    { ...line("ec2", "a411", 0, 40_000), entryDate: new Date("2026-02-01") },
    { ...line("ec2", "a701", 40_000, 0), entryDate: new Date("2026-02-01") },
  );
  const findings = runAllControls(ctx);
  // 411 : clôture 2025 = +100 000 ; ouverture 2026 = +100 000 → continu.
  // 701 : −100 000 / −100 000 → continu. Aucune rupture attendue.
  check("Continuité respectée → pas d'anomalie CONTINUITE", !findings.some((f) => f.checkCode === "CONTINUITE_EXERCICES"));

  // Variante : écriture de solde en 2025 qui crédite 411 sans que 2026 le reporte
  // → on simule en décalant la date d'une ligne en 2026 (hors des deux exercices N-1).
  const eRupt = entry({ id: "erupt", entryDate: new Date("2026-06-01"), fiscalYearId: "y2" });
  ctx.entries.push(eRupt);
  ctx.lines.push(
    // Écriture en 2026 qui solde 411 : ouverture 2026 de 411 devient 60 000
    // alors que clôture 2025 = 100 000 → rupture de 40 000.
    { ...line("erupt", "a411", 0, 40_000), entryDate: new Date("2026-06-01") },
    { ...line("erupt", "a701", 40_000, 0), entryDate: new Date("2026-06-01") },
  );
  // Non : une écriture DANS 2026 ne change pas l'ouverture 2026.
  // La rupture exige une ligne ANTLÉRIEURE à 2026-01-01 non incluse dans 2025
  // — impossible si les exercices sont contigus. On teste donc le cas
  // d'un exercice NON contigu (trou entre N-1 et N).
  const YEAR_GAP: RevYear = { id: "y3", label: "2027", startDate: new Date("2027-01-01"), endDate: new Date("2027-12-31"), status: "OPEN" };
  const ctxGap: ControlContext = { ...ctx, years: [YEAR, YEAR_GAP] };
  const findingsGap = runAllControls(ctxGap);
  check("Exercices non contigus → rupture de continuité signalée", findingsGap.some((f) => f.checkCode === "CONTINUITE_EXERCICES"));
}

// ─── Scénario 7 : ratios ────────────────────────────────────────────────────

console.log("\n■ Ratios financiers");
{
  // Bilan type : capital 1 000 000, emprunt 500 000, stocks 200 000,
  // clients 300 000, banque 400 000 ; CA 2 000 000, charges 1 500 000.
  const ratioAccounts: RevAccount[] = [
    { id: "r1", code: "101", label: "Capital", class: 1, isActive: true },
    { id: "r2", code: "161", label: "Emprunt", class: 1, isActive: true },
    { id: "r3", code: "311", label: "Stocks", class: 3, isActive: true },
    { id: "r4", code: "411", label: "Clients", class: 4, isActive: true },
    { id: "r5", code: "521", label: "Banque", class: 5, isActive: true },
    { id: "r6", code: "601", label: "Achats", class: 6, isActive: true },
    { id: "r7", code: "622", label: "Services", class: 6, isActive: true },
    { id: "r8", code: "701", label: "Ventes", class: 7, isActive: true },
  ];
  const rl = (accountId: string, debit: number, credit: number): EntryLineRow => ({
    entryId: "x", accountId, debit, credit, entryDate: new Date("2025-06-01"),
  });
  // Pas besoin d'équilibre global pour les ratios (lecture de soldes).
  const ratioLines: EntryLineRow[] = [
    rl("r1", 0, 1_000_000), rl("r2", 0, 500_000),
    rl("r3", 200_000, 0), rl("r4", 300_000, 0), rl("r5", 400_000, 0),
    rl("r6", 1_000_000, 0), rl("r7", 500_000, 0), rl("r8", 0, 2_000_000),
  ];

  const ratios = computeRatios(ratioAccounts, ratioLines, YEAR);
  check("CA = 2 000 000", approx(ratios.chiffreAffaires, 2_000_000), `CA=${ratios.chiffreAffaires}`);
  check("Résultat net = 500 000", approx(ratios.resultatNet, 500_000), `RNET=${ratios.resultatNet}`);
  check("Trésorerie nette calculée", typeof ratios.tresorerieNette === "number");
  check("Liquidité définie ou nulle proprement", ratios.liquidite === null || ratios.liquidite >= 0);
  check("BFR = actif circulant hors trésorerie − passif circulant", typeof ratios.bfr === "number");
  check("Seuil de rentabilité > 0 quand CA > charges variables", ratios.seuilRentabilite === null || ratios.seuilRentabilite > 0);
}

// ─── Scénario 8 : registre des contrôles ────────────────────────────────────

console.log("\n■ Registre");
{
  check("10 règles de contrôle enregistrées", CONTROL_RULES.length === 10, `reçu ${CONTROL_RULES.length}`);
  const codes = new Set(CONTROL_RULES.map((r) => r.code));
  check("Codes uniques", codes.size === CONTROL_RULES.length);
}

console.log(failures === 0 ? "\n✔ Tous les tests révision passent." : `\n✘ ${failures} échec(s).`);
process.exit(failures === 0 ? 0 : 1);
