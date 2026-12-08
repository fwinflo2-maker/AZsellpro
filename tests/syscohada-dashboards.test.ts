// Audit 2026-12-06 — indicateurs des tableaux de bord, états comptables et
// conformité SYSCOHADA révisé (fonctions pures, sans base de données).
// Exécution : npx tsx tests/syscohada-dashboards.test.ts [dossier-pdf]

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import { computeSalesMetrics, lineHt, weightedAverageCost, variationPct, type MetricLine } from "../src/lib/sales-metrics";
import { computeSig, mergeSixColumnBalance, runningBalances } from "../src/lib/reports/accounting-reports";
import { assetAccounts, fundingAccounts, dueDepreciationMonths } from "../src/lib/immobilisations";
import { previousPeriod, resolvePeriod } from "../src/lib/supervision";
import { OHADA_STANDARD, LEGACY_PLAN_LABELS } from "../src/lib/ohada-plan";
import { DSF_DEFAULT_MAPPINGS } from "../src/lib/dsf/templates";
import { generateExecutiveReportPdf } from "../src/lib/pdf/report-pdf";

let passed = 0;
async function test(name: string, fn: () => void | Promise<void>) {
  await fn();
  passed += 1;
  console.log(`✓ ${name}`);
}
const near = (a: number, b: number, eps = 0.01) => assert.ok(Math.abs(a - b) <= eps, `${a} ≠ ${b}`);

const line = (o: Partial<MetricLine>): MetricLine => ({
  documentId: "d1", agencyId: "A", isCreditNote: false, docSubtotal: 0, itemId: "i1",
  quantity: 1, total: 0, taxRate: 18, unitCost: 0, ...o,
});

async function main() {
  // ─── Indicateurs commerciaux ──────────────────────────────────────────────
  await test("CA = HT (TVA 18 % exclue) et marge calculée sur le HT", () => {
    // 2 × 10 000 HT = 20 000 HT, TTC 23 600 ; coût 6 000/u
    const m = computeSalesMetrics([line({ docSubtotal: 20_000, quantity: 2, total: 23_600, unitCost: 6_000 })]);
    near(m.ca, 20_000);
    near(m.cost, 12_000);
    near(m.marge, 8_000);
  });

  await test("remise globale d'en-tête proratisée sur les lignes", () => {
    // Lignes HT 10 000 + 30 000 = 40 000 ; remise globale 4 000 → sous-total 36 000
    const m = computeSalesMetrics([
      line({ docSubtotal: 36_000, itemId: "a", total: 11_800, unitCost: 0 }),
      line({ docSubtotal: 36_000, itemId: "b", total: 35_400, unitCost: 0 }),
    ]);
    near(m.ca, 36_000);
    near(m.byItem.get("a")!.ca, 9_000);
    near(m.byItem.get("b")!.ca, 27_000);
  });

  await test("avoirs déduits du CA, des quantités et du coût des ventes", () => {
    const m = computeSalesMetrics([
      line({ documentId: "f", docSubtotal: 50_000, quantity: 5, total: 59_000, unitCost: 6_000 }),
      line({ documentId: "av", isCreditNote: true, docSubtotal: 10_000, quantity: 1, total: 11_800, unitCost: 6_000 }),
    ]);
    near(m.ca, 40_000);
    near(m.qty, 4);
    near(m.marge, 40_000 - 24_000);
  });

  await test("lignes sans TVA et ventilation par agence", () => {
    assert.equal(lineHt(5_000, 0), 5_000);
    const m = computeSalesMetrics([
      line({ agencyId: "A", docSubtotal: 5_000, total: 5_000, taxRate: 0 }),
      line({ documentId: "d2", agencyId: "B", docSubtotal: 1_000, total: 1_180 }),
    ]);
    near(m.byAgency.get("A")!.ca, 5_000);
    near(m.byAgency.get("B")!.ca, 1_000);
  });

  await test("variation en % et période calendaire précédente", () => {
    assert.equal(variationPct(110, 100), 10);
    assert.equal(variationPct(10, 0), null);
    const dec = { from: new Date(2026, 11, 1), to: new Date(2027, 0, 1), label: "déc." };
    const prev = previousPeriod(dec, "month");
    assert.equal(prev.from.getTime(), new Date(2026, 10, 1).getTime());
    assert.equal(prev.to.getTime(), dec.from.getTime());
    const q = previousPeriod({ from: new Date(2026, 9, 1), to: new Date(2027, 0, 1), label: "T4" }, "quarter");
    assert.equal(q.from.getTime(), new Date(2026, 6, 1).getTime());
    const y = previousPeriod(resolvePeriod("year"), "year");
    assert.equal(y.from.getFullYear(), new Date().getFullYear() - 1);
  });

  // ─── CMUP ─────────────────────────────────────────────────────────────────
  await test("coût moyen unitaire pondéré à l'entrée en stock", () => {
    assert.equal(weightedAverageCost(10, 1_000, 10, 2_000), 1_500);
    assert.equal(weightedAverageCost(0, 1_000, 5, 1_800), 1_800); // stock vide
    assert.equal(weightedAverageCost(-3, 1_000, 5, 1_800), 1_800); // stock négatif
    assert.equal(weightedAverageCost(10, 1_000, 0, 9_999), 1_000);
  });

  // ─── États comptables ─────────────────────────────────────────────────────
  await test("SIG SYSCOHADA : marge, VA, EBE, RAO, HAO, impôt, résultat net", () => {
    const sig = computeSig([
      { code: "701", debit: 0, credit: 1_000_000 },
      { code: "601", debit: 600_000, credit: 0 },
      { code: "6031", debit: 0, credit: 50_000 }, // stockage
      { code: "622", debit: 100_000, credit: 0 },
      { code: "661", debit: 150_000, credit: 0 },
      { code: "6813", debit: 40_000, credit: 0 },
      { code: "671", debit: 10_000, credit: 0 },
      { code: "82", debit: 0, credit: 30_000 },
      { code: "81", debit: 20_000, credit: 0 },
      { code: "891", debit: 30_000, credit: 0 },
    ]);
    assert.equal(sig.chiffreAffaires, 1_000_000);
    assert.equal(sig.margeCommerciale, 450_000);
    assert.equal(sig.valeurAjoutee, 350_000);
    assert.equal(sig.ebe, 200_000);
    assert.equal(sig.resultatExploitation, 160_000);
    assert.equal(sig.resultatFinancier, -10_000);
    assert.equal(sig.rao, 150_000);
    assert.equal(sig.resultatHao, 10_000);
    assert.equal(sig.impot, 30_000);
    assert.equal(sig.resultatNet, 130_000);
  });

  await test("balance 6 colonnes : ouverture + mouvements = clôture, gestion remise à zéro", () => {
    const opening = [
      { code: "521", label: "Banque", class: 5, debit: 500, credit: 200, balance: 300 },
      { code: "130", label: "Résultat en instance", class: 1, debit: 0, credit: 300, balance: -300 },
    ];
    const closing = [
      { code: "521", label: "Banque", class: 5, debit: 900, credit: 250, balance: 650 },
      { code: "130", label: "Résultat en instance", class: 1, debit: 0, credit: 300, balance: -300 },
      { code: "701", label: "Ventes", class: 7, debit: 0, credit: 350, balance: -350 },
    ];
    const rows = mergeSixColumnBalance(opening, closing);
    const bank = rows.find((r) => r.code === "521")!;
    assert.deepEqual([bank.openingD, bank.moveD, bank.moveC, bank.closingD], [300, 400, 50, 650]);
    const sales = rows.find((r) => r.code === "701")!;
    assert.deepEqual([sales.openingC, sales.moveC, sales.closingC], [0, 350, 350]);
    const res = rows.find((r) => r.code === "130")!;
    assert.deepEqual([res.openingC, res.moveD, res.moveC, res.closingC], [300, 0, 0, 300]);
    const sum = (k: "closingD" | "closingC" | "moveD" | "moveC") => rows.reduce((s, r) => s + r[k], 0);
    assert.equal(sum("closingD"), sum("closingC"));
  });

  await test("grand livre : solde progressif depuis le solde d'ouverture", () => {
    const r = runningBalances(1_000, [{ debit: 500, credit: 0 }, { debit: 0, credit: 2_000 }]);
    assert.deepEqual(r.map((x) => x.balance), [1_500, -500]);
  });

  // ─── Immobilisations ──────────────────────────────────────────────────────
  await test("immobilisations : comptes SYSCOHADA révisé par catégorie", () => {
    assert.equal(assetAccounts("VEHICULE").amort[0], "2845");
    assert.equal(assetAccounts("INFORMATIQUE").asset[0], "2442");
    assert.equal(assetAccounts("MOBILIER").asset[0], "2444");
    assert.equal(assetAccounts("CONSTRUCTION").asset[0], "231");
    assert.deepEqual(assetAccounts("LOGICIEL").dotation, ["6812", "681"]);
    assert.ok(!assetAccounts("MATERIEL").asset.includes("21"), "21 = incorporelles en SYSCOHADA");
    assert.equal(fundingAccounts(undefined)[0], "481");
    assert.equal(fundingAccounts("APPORT")[0], "101");
  });

  await test("amortissements : rattrapage des mois manquants, prorata mensuel", () => {
    const now = new Date(2026, 4, 20); // mai 2026
    const due = dueDepreciationMonths(new Date(2026, 0, 15), [{ year: 2026, month: 2 }], now);
    assert.deepEqual(due, [{ year: 2026, month: 3 }, { year: 2026, month: 4 }, { year: 2026, month: 5 }]);
    const fromFirst = dueDepreciationMonths(new Date(2026, 3, 1), [], now);
    assert.deepEqual(fromFirst, [{ year: 2026, month: 4 }, { year: 2026, month: 5 }]);
    assert.deepEqual(dueDepreciationMonths(new Date(2026, 11, 20), [], new Date(2027, 0, 5)), [{ year: 2027, month: 1 }]);
  });

  // ─── Plan comptable & DSF ─────────────────────────────────────────────────
  await test("plan SYSCOHADA révisé : nomenclature des classes 2, 6, 7 et 8", () => {
    const plan = new Map(OHADA_STANDARD.map(([c, l, k]) => [c, { l, k }]));
    assert.equal(plan.get("21")?.l, "Immobilisations incorporelles");
    assert.equal(plan.get("22")?.l, "Terrains");
    assert.equal(plan.get("481")?.l, "Fournisseurs d'investissements");
    assert.equal(plan.get("69")?.l, "Dotations aux provisions et aux dépréciations");
    assert.equal(plan.get("71")?.l, "Subventions d'exploitation");
    assert.equal(plan.get("82")?.l, "Produits des cessions d'immobilisations");
    assert.equal(plan.get("87")?.l, "Participation des travailleurs");
    assert.equal(plan.get("89")?.k, 8);
    assert.equal(new Set(OHADA_STANDARD.map(([c]) => c)).size, OHADA_STANDARD.length, "codes en double");
    for (const [code, , cls] of OHADA_STANDARD) assert.equal(Number(code[0]), cls, `classe incohérente ${code}`);
    for (const code of Object.keys(LEGACY_PLAN_LABELS)) assert.ok(plan.has(code), `libellé legacy sans compte ${code}`);
  });

  await test("comptes utilisés par les moteurs présents dans le plan", () => {
    const codes = new Set(OHADA_STANDARD.map(([c]) => c));
    for (const c of ["411", "701", "443", "401", "601", "445", "521", "571", "631", "130", "481", "2442", "2444", "2845", "2844", "2831", "2813", "6812", "6813", "709"]) {
      assert.ok(codes.has(c), `compte ${c} absent du plan`);
    }
    for (const cat of [undefined, "VEHICULE", "INFORMATIQUE", "MOBILIER", "CONSTRUCTION", "MATERIEL", "LOGICIEL"]) {
      const a = assetAccounts(cat);
      assert.ok(codes.has(a.asset[0]) && codes.has(a.amort[0]) && codes.has(a.dotation[0]), `comptes ${cat}`);
    }
  });

  await test("DSF : 78 = transferts de charges, 79 = reprises, 69 = dotations", () => {
    const m = (code: string) => DSF_DEFAULT_MAPPINGS.find((x) => x.accountCode === code && x.sheet === "COMPTE_RESULTAT")?.poste;
    assert.equal(m("78"), "TRANSF");
    assert.equal(m("79"), "REPR");
    assert.equal(m("797"), "REPR_FIN");
    assert.equal(m("69"), "DOT");
  });

  // ─── Moteur PDF ───────────────────────────────────────────────────────────
  await test("moteur PDF : blocs, totaux, visas, pagination", async () => {
    const outDir = process.argv[2];
    const rows: (string | number)[][] = [["01/01/2026", "AN", "—", "Solde d'ouverture", "", "1 500 000", "", "1 500 000 D"]];
    for (let i = 1; i <= 70; i++) rows.push([`${String((i % 28) + 1).padStart(2, "0")}/03/2026`, i % 2 ? "VE" : "BQ", `FAC-2026-${String(i).padStart(5, "0")}`, `Facture client n°${i} — Société Exemple SARL`, i % 5 ? "" : "AA", i % 2 ? "118 000" : "", i % 2 ? "" : "59 000", `${1_500_000 + i * 29_500} D`]);
    rows.push(["", "", "", "Total des mouvements", "", "4 130 000", "2 065 000", ""], ["", "", "", "Solde de clôture", "", "3 565 000", "", "3 565 000 D"]);
    const styles = rows.map((_, i) => (i === 0 ? "opening" : i === rows.length - 2 ? "subtotal" : i === rows.length - 1 ? "total" : "normal")) as ("opening" | "subtotal" | "total" | "normal")[];
    const company = { name: "Société Exemple SARL", legalForm: "SARL", taxId: "M0123456789", rccm: "RCCM-ABJ-2024-B-0001", address: "Abidjan, Plateau", phone: "+225 27 00 00 00" };
    const ledger = await generateExecutiveReportPdf({
      company, title: "GRAND LIVRE DU COMPTE", subtitle: "411 — Clients", badge: "EXERCICE 2026", orientation: "landscape",
      confidential: true, editedBy: "Comptable démo",
      meta: [["Compte", "411 — Clients"], ["Classe", "4 — Comptes de tiers"], ["Période", "Du 01/01/2026 au 31/12/2026"], ["Périmètre", "Toutes agences"], ["Statut", "Exercice ouvert — provisoire"], ["Référentiel", "SYSCOHADA révisé"]],
      kpis: [{ label: "Solde d'ouverture", value: "1 500 000 D" }, { label: "Mouvements débit", value: "4 130 000", sub: "70 écritures" }, { label: "Mouvements crédit", value: "2 065 000" }, { label: "Solde de clôture", value: "3 565 000 D", sub: "Solde débiteur" }],
      blocks: [{ type: "table", title: "Détail des écritures", headers: ["Date", "Jnl", "Pièce", "Libellé", "Let.", "Débit", "Crédit", "Solde"], widths: [9, 5, 11, 37, 5, 11, 11, 11], numericCols: [5, 6, 7], rows, rowStyles: styles }],
      signatures: ["Établi par — Le Comptable", "Vérifié par — Le Chef comptable / DAF"],
    });
    assert.ok(ledger.subarray(0, 5).toString() === "%PDF-");
    const direction = await generateExecutiveReportPdf({
      company, title: "RAPPORT DE GESTION", subtitle: "Direction générale — tableau de bord consolidé", badge: "DÉCEMBRE 2026",
      confidential: true, editedBy: "DG démo",
      meta: [["Période", "Du 01/12/2026 au 06/12/2026"], ["Comparaison", "mois précédent"], ["Périmètre", "3 agence(s)"], ["Devise", "XOF"], ["Référentiel", "SYSCOHADA révisé"], ["Sources", "Ventes, achats, trésorerie"]],
      kpis: [
        { label: "Chiffre d'affaires HT", value: "48 250 000 FCFA", sub: "+12,4 % vs période préc.", tone: "up" },
        { label: "Marge commerciale", value: "11 380 000 FCFA", sub: "Taux 23,6 % · −2,1 %", tone: "down" },
        { label: "Excédent brut d'exploitation", value: "6 900 000 FCFA", tone: "up", sub: "Comptabilité SYSCOHADA" },
        { label: "Résultat net comptable", value: "4 120 000 FCFA", tone: "up", sub: "Bénéfice" },
        { label: "Disponibilités", value: "21 400 000 FCFA", sub: "Banques + caisses" },
        { label: "Trésorerie projetée 30 j", value: "-1 250 000 FCFA", tone: "alert", sub: "Besoin de financement" },
        { label: "Créances clients", value: "18 900 000 FCFA", sub: "2 dépassement(s)", tone: "alert" },
        { label: "Dettes fournisseurs", value: "9 450 000 FCFA", sub: "Stock 32 M" },
      ],
      blocks: [
        { type: "heading", number: "1", title: "Synthèse et analyse de la période", subtitle: "Constats automatiques." },
        { type: "callout", tone: "success", title: "Activité commerciale", body: "Le chiffre d'affaires HT net s'établit à 48 250 000 FCFA (214 factures), en hausse de 12,4 % par rapport à la période précédente." },
        { type: "callout", tone: "danger", title: "Trésorerie à 30 jours", body: "Trésorerie projetée −1 250 000 FCFA : un besoin de financement est à anticiper." },
        { type: "bars", title: "Chiffre d'affaires HT par agence", rows: [{ label: "ABJ — Abidjan Plateau", value: 28e6, display: "28 000 000" }, { label: "BKE — Bouaké", value: 12e6, display: "12 000 000" }, { label: "SPD — San Pedro", value: 8.25e6, display: "8 250 000" }] },
        { type: "table", title: "Soldes intermédiaires de gestion", headers: ["Rubrique", "Période", "Précédente", "Variation"], numericCols: [1, 2, 3], widths: [46, 19, 19, 16],
          rows: [["Chiffre d'affaires (70)", "48 250 000", "42 930 000", "+12,4 %"], ["Marge commerciale", "11 380 000", "11 620 000", "−2,1 %"], ["Valeur ajoutée", "9 100 000", "8 700 000", "+4,6 %"], ["EBE", "6 900 000", "6 300 000", "+9,5 %"], ["RÉSULTAT NET", "4 120 000", "3 800 000", "+8,4 %"]],
          rowStyles: ["normal", "subtotal", "subtotal", "subtotal", "total"] },
      ],
      signatures: ["Le Directeur administratif et financier", "Le Directeur général"],
    });
    assert.ok(direction.length > 5_000);
    if (outDir) {
      fs.mkdirSync(outDir, { recursive: true });
      fs.writeFileSync(path.join(outDir, "grand-livre-exemple.pdf"), ledger);
      fs.writeFileSync(path.join(outDir, "rapport-gestion-exemple.pdf"), direction);
    }
  });

  console.log(`\nTous les tests SYSCOHADA / tableaux de bord passent (${passed} tests).`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
