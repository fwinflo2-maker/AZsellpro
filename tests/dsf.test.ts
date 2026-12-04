// Tests DSF — moteur de calcul des états financiers.
// Exécution : npx tsx tests/dsf.test.ts
// Couvre :
//   - balance 6 colonnes sur un jeu d'écritures-type (bilan et flux attendus) ;
//   - une balance déséquilibrée produit une anomalie bloquante (empêche l'arrêté) ;
//   - l'empreinte d'une version arrêtée détecte toute altération.

import {
  computeBalance6,
  computeSheet,
  computeTft,
  resolveMappings,
  runControls,
  snapshotFingerprint,
  verifySnapshotFingerprintSafe,
  sourcesFingerprint,
  type AccountRow,
  type EntryLineRow,
} from "@/lib/dsf/engine";
import { DSF_SHEETS, DSF_DEFAULT_MAPPINGS } from "@/lib/dsf/templates";

let failures = 0;
function check(name: string, cond: boolean, extra?: string) {
  if (cond) console.log(`  ✔ ${name}`);
  else { failures++; console.error(`  ✘ ${name}${extra ? ` — ${extra}` : ""}`); }
}
const approx = (a: number, b: number) => Math.abs(a - b) < 0.01;

// ─── Jeu d'écritures de test ────────────────────────────────────────────────
// Exercice N : 2025 — N-1 : 2024.
// Écriture d'ouverture (2024) : capital 10 000 000 apporté en caisse.
// Exercice 2025 : vente encaissée 1 000 000 ; charge payée 400 000.

const ACCOUNTS: AccountRow[] = [
  { id: "a101", code: "101", label: "Capital social", class: 1 },
  { id: "a411", code: "411", label: "Clients", class: 4 },
  { id: "a571", code: "571", label: "Caisse", class: 5 },
  { id: "a601", code: "601", label: "Achats de marchandises", class: 6 },
  { id: "a621", code: "621", label: "Locations", class: 6 },
  { id: "a701", code: "701", label: "Ventes de marchandises", class: 7 },
];

const YEAR_N = { id: "y2025", label: "2025", startDate: new Date("2025-01-01"), endDate: new Date("2025-12-31") };
const YEAR_N1 = { id: "y2024", label: "2024", startDate: new Date("2024-01-01"), endDate: new Date("2024-12-31") };

let seq = 0;
const L = (accountId: string, debit: number, credit: number, date: string): EntryLineRow => ({
  entryId: `e${++seq}`, accountId, debit, credit, entryDate: new Date(date),
});

const LINES: EntryLineRow[] = [
  // Apport en capital (exercice N-1)
  L("a571", 10_000_000, 0, "2024-06-01"),
  { ...L("a101", 0, 10_000_000, "2024-06-01"), entryId: "e-capital" },
  // Exercice N : vente encaissée
  L("a571", 1_000_000, 0, "2025-03-01"),
  { ...L("a701", 0, 1_000_000, "2025-03-01"), entryId: "e-vente" },
  // Exercice N : charge réglée en caisse
  L("a621", 400_000, 0, "2025-04-01"),
  { ...L("a571", 0, 400_000, "2025-04-01"), entryId: "e-charge" },
];

const RULES = DSF_DEFAULT_MAPPINGS.map((m) => ({
  accountCode: m.accountCode, sheet: m.sheet, poste: m.poste, sign: m.sign ?? 1, note: m.note ?? null,
}));
const SHEET_KEYS = ["BILAN_ACTIF", "BILAN_PASSIF", "COMPTE_RESULTAT", "TRESORERIE"] as const;

console.log("\n■ Jeu d'écritures type — exercice 2025");

const balanceN = computeBalance6(ACCOUNTS, LINES, YEAR_N);
const balanceN1 = computeBalance6(ACCOUNTS, LINES, YEAR_N1);
const mappingN = resolveMappings(ACCOUNTS, RULES, [...SHEET_KEYS], balanceN);

// ─── Balance 6 colonnes ─────────────────────────────────────────────────────
const b571 = balanceN.find((b) => b.code === "571")!;
const b701 = balanceN.find((b) => b.code === "701")!;
const b101 = balanceN.find((b) => b.code === "101")!;
check("571 ouverture = 10 000 000 (report N-1)", approx(b571.openDebit - b571.openCredit, 10_000_000));
check("571 mouvements nets = +600 000", approx(b571.movDebit - b571.movCredit, 600_000));
check("571 clôture = 10 600 000", approx(b571.net, 10_600_000));
check("701 solde créditeur = −1 000 000", approx(b701.net, -1_000_000));
check("101 solde créditeur = −10 000 000", approx(b101.net, -10_000_000));
check("411 non mouvementé → absent de la balance", !balanceN.some((b) => b.code === "411"));

// ─── Compte de résultat ─────────────────────────────────────────────────────
const cr = computeSheet(DSF_SHEETS[2], balanceN, mappingN, { sheetKey: "COMPTE_RESULTAT" });
check("CR : chiffre d'affaires = 1 000 000", approx(cr.totals["CA"] ?? NaN, 1_000_000), `CA=${cr.totals["CA"]}`);
check("CR : valeur ajoutée = 600 000", approx(cr.totals["VA"] ?? NaN, 600_000), `VA=${cr.totals["VA"]}`);
check("CR : résultat net = 600 000", approx(cr.totals["RNET"] ?? NaN, 600_000));

// ─── Bilan ──────────────────────────────────────────────────────────────────
const mappingNForBilan = mappingN;
const resultNet = cr.totals["RNET"] ?? 0;
const actif = computeSheet(DSF_SHEETS[0], balanceN, mappingNForBilan, { sheetKey: "BILAN_ACTIF", resultNet });
const passif = computeSheet(DSF_SHEETS[1], balanceN, mappingNForBilan, { sheetKey: "BILAN_PASSIF", resultNet });
check("Bilan : TOTAL ACTIF = 10 600 000", approx(actif.totals["TA"] ?? NaN, 10_600_000), `TA=${actif.totals["TA"]}`);
check("Bilan : TOTAL PASSIF = 10 600 000", approx(passif.totals["TP"] ?? NaN, 10_600_000), `TP=${passif.totals["TP"]}`);
check("Bilan : ressources propres = 10 600 000 (capital + résultat)", approx((passif.totals["TOT_RP"] ?? NaN), 10_600_000));

// ─── Flux de trésorerie ─────────────────────────────────────────────────────
const entriesN = [
  { lines: [
    { accountId: "a571", debit: 10_000_000, credit: 0 },
    { accountId: "a101", debit: 0, credit: 10_000_000 },
  ] },
  { lines: [
    { accountId: "a571", debit: 1_000_000, credit: 0 },
    { accountId: "a701", debit: 0, credit: 1_000_000 },
  ] },
  { lines: [
    { accountId: "a621", debit: 400_000, credit: 0 },
    { accountId: "a571", debit: 0, credit: 400_000 },
  ] },
];
// Le TFT ne doit considérer que les écritures de l'exercice N : on passe les
// lignes de l'exercice N uniquement (filtrées par la couche store en réel).
const tft = computeTft(ACCOUNTS, entriesN.slice(1), balanceN, mappingN);
check("TFT : ouverture = 10 000 000", approx(tft.ouverture, 10_000_000));
check("TFT : clôture = 10 600 000", approx(tft.cloture, 10_600_000));
check("TFT : flux exploitation = +600 000", approx(tft.flows["F_EXP"] ?? NaN, 600_000), `F_EXP=${tft.flows["F_EXP"]}`);
check("TFT : ouverture + flux = clôture", approx(tft.ouverture + (tft.flows["F_EXP"] ?? 0), tft.cloture));

// ─── Contrôles ──────────────────────────────────────────────────────────────
const controls = runControls({
  balance: balanceN,
  bilanActif: actif,
  bilanPassif: passif,
  cr,
  tft,
  mapping: mappingN,
  accounts: ACCOUNTS,
});
check("Tous les contrôles OK (pas d'erreur)", !controls.hasErrors, controls.anomalies.map((a) => a.message).join(" | "));
check("Check BILAN_EQUILIBRE présent et OK", controls.checks.find((c) => c.code === "BILAN_EQUILIBRE")?.ok === true);

// ─── Comparaison N / N-1 ────────────────────────────────────────────────────
const mappingN1 = resolveMappings(ACCOUNTS, RULES, [...SHEET_KEYS], balanceN1);
const crN1 = computeSheet(DSF_SHEETS[2], balanceN1, mappingN1, { sheetKey: "COMPTE_RESULTAT" });
const actifN1 = computeSheet(DSF_SHEETS[0], balanceN1, mappingN1, { sheetKey: "BILAN_ACTIF", resultNet: crN1.totals["RNET"] ?? 0 });
const passifN1 = computeSheet(DSF_SHEETS[1], balanceN1, mappingN1, { sheetKey: "BILAN_PASSIF", resultNet: crN1.totals["RNET"] ?? 0 });
check("N-1 : résultat net = 0", approx(crN1.totals["RNET"] ?? NaN, 0));
check("N-1 : bilan équilibré (10 M = 10 M)", approx(actifN1.totals["TA"] ?? NaN, 10_000_000) && approx(passifN1.totals["TP"] ?? NaN, 10_000_000));

// ─── Balance déséquilibrée → bloque l'arrêté ────────────────────────────────
console.log("\n■ Balance déséquilibrée");
const BAD_LINES: EntryLineRow[] = [
  L("a571", 100_000, 0, "2025-05-01"),
  { ...L("a701", 0, 90_000, "2025-05-01"), entryId: "e-bad" }, // 100k ≠ 90k
];
const badBalance = computeBalance6(ACCOUNTS, BAD_LINES, YEAR_N);
const badMapping = resolveMappings(ACCOUNTS, RULES, [...SHEET_KEYS], badBalance);
const badCr = computeSheet(DSF_SHEETS[2], badBalance, badMapping, { sheetKey: "COMPTE_RESULTAT" });
const badActif = computeSheet(DSF_SHEETS[0], badBalance, badMapping, { sheetKey: "BILAN_ACTIF", resultNet: badCr.totals["RNET"] ?? 0 });
const badPassif = computeSheet(DSF_SHEETS[1], badBalance, badMapping, { sheetKey: "BILAN_PASSIF", resultNet: badCr.totals["RNET"] ?? 0 });
const badTft = computeTft(ACCOUNTS, [{ lines: [
  { accountId: "a571", debit: 100_000, credit: 0 },
  { accountId: "a701", debit: 0, credit: 90_000 },
] }], badBalance, badMapping);
const badControls = runControls({
  balance: badBalance,
  bilanActif: badActif,
  bilanPassif: badPassif,
  cr: badCr,
  tft: badTft,
  mapping: badMapping,
  accounts: ACCOUNTS,
});
check("Anomalie EQUILIBRE_BALANCE détectée", badControls.anomalies.some((a) => a.code === "EQUILIBRE_BALANCE" && a.severity === "error"));
check("hasErrors = true → l'arrêté serait refusé", badControls.hasErrors === true);

// ─── Empreinte de version arrêtée ───────────────────────────────────────────
console.log("\n■ Empreinte de la version arrêtée");
const snapshot = { sheets: actif.items, totals: actif.totals, computedAt: "2026-01-01T00:00:00.000Z" };
const fp = snapshotFingerprint(snapshot);
check("Empreinte stable sur le même snapshot", snapshotFingerprint(snapshot) === fp);
check("Empreinte différente si le snapshot change", snapshotFingerprint({ ...snapshot, totals: { TA: 1 } }) !== fp);
check("verifySnapshotFingerprint accepte l'original", verifySnapshotFingerprintSafe(snapshot, fp));
check("verifySnapshotFingerprint rejette une altération", !verifySnapshotFingerprintSafe({ ...snapshot, sheets: [] }, fp));
const h1 = sourcesFingerprint([{ entryId: "e1", accountId: "a", debit: 100, credit: 0 }]);
const h2 = sourcesFingerprint([{ entryId: "e1", accountId: "a", debit: 100, credit: 0 }, { entryId: "e2", accountId: "b", debit: 50, credit: 50 }]);
check("Empreinte sources : identique données identiques", sourcesFingerprint([{ entryId: "e1", accountId: "a", debit: 100, credit: 0 }]) === h1);
check("Empreinte sources : change si une écriture est ajoutée", h2 !== h1);

// ─── Correspondance : préfixe le plus long + EXCL ──────────────────────────
console.log("\n■ Table de correspondance");
const acc419: AccountRow = { id: "a419", code: "419", label: "Clients créditeurs", class: 4 };
const lines419 = [L("a419", 0, 50_000, "2025-06-01"), { ...L("a101", 50_000, 0, "2025-06-01"), entryId: "e-x" }];
const bal419 = computeBalance6([...ACCOUNTS, acc419], lines419, YEAR_N);
const map419 = resolveMappings([...ACCOUNTS, acc419], RULES, [...SHEET_KEYS], bal419);
const actif419 = computeSheet(DSF_SHEETS[0], bal419, map419, { sheetKey: "BILAN_ACTIF", resultNet: 0 });
const creItem = actif419.items.find((i) => i.code === "CLI");
check("419 (clients créditeurs) exclu des clients de l'actif via règle EXCL", !(creItem?.accounts ?? []).some((a) => a.code === "419"));
const passif419 = computeSheet(DSF_SHEETS[1], bal419, map419, { sheetKey: "BILAN_PASSIF", resultNet: 0 });
const cliRec = passif419.items.find((i) => i.code === "CLI_REC");
check("419 repris au passif (clients, avances reçues)", (cliRec?.accounts ?? []).some((a) => a.code === "419"));

console.log(failures === 0 ? "\n✔ Tous les tests DSF passent." : `\n✘ ${failures} test(s) en échec.`);
process.exit(failures === 0 ? 0 : 1);
