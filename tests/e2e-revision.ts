// Vérification de bout en bout du module Révision comptable sur la base réelle.
//
//   npx tsx tests/e2e-revision.ts          → contrôles + lectures (crée un RevisionRun)
//   npx tsx tests/e2e-revision.ts --write  → + validation d'un lot et tests de clôture
//
// Toutes les sections sont autonomes : un échec est rapporté mais n'arrête pas
// les suivantes. Code de sortie 1 si au moins un contrôle est en échec.

import { prisma } from "../src/lib/prisma";
import {
  blockingFindingsForMonth,
  closePeriod,
  countOpenFindings,
  getFinancialAnalysis,
  listBudgetLines,
  listFindings,
  listPendingEntries,
  listPeriodCloses,
  listRuns,
  listValidationBatches,
  runRevision,
  validateEntriesBatch,
} from "../src/lib/revision/store";

const WRITE = process.argv.includes("--write");
let failures = 0;

function check(name: string, cond: boolean, extra = "") {
  if (cond) console.log(`  ✔ ${name}`);
  else { console.log(`  ✘ ${name} ${extra}`); failures++; }
}

function section(title: string) {
  console.log(`\n■ ${title}`);
}

async function main() {
  const fy = await prisma.fiscalYear.findFirst({ orderBy: { startDate: "desc" } });
  if (!fy) { console.log("Aucun exercice en base."); process.exit(1); }
  const companyId = fy.companyId;
  console.log(`Société : ${companyId} — exercice ${fy.label} (${fy.startDate.toISOString().slice(0, 10)} → ${fy.endDate.toISOString().slice(0, 10)})`);
  if (!WRITE) console.log("Mode lecture seule (ajouter --write pour tester les écritures).");

  // ── 1. Exécution des contrôles ──────────────────────────────────────────
  section("Exécution des contrôles");
  const run = await runRevision(companyId, null, "MANUAL");
  console.log(`  run ${run.runId} : ${run.detected} détectée(s), ${run.created} créée(s), ${run.resolved} résolue(s), ${run.openBlocking} bloquante(s)`);
  check("Exécution terminée sans erreur", run.detected >= 0);

  const counts = await countOpenFindings(companyId);
  console.log(`  anomalies ouvertes : ${counts.BLOCKING} bloquante(s), ${counts.WARNING} alerte(s), ${counts.INFO} info`);
  check("Compteurs cohérents avec le run", counts.BLOCKING === run.openBlocking, `attendu ${run.openBlocking}, lu ${counts.BLOCKING}`);

  // ── 2. Liste des anomalies ──────────────────────────────────────────────
  section("Liste des anomalies");
  const findings = await listFindings(companyId, { take: 10 });
  for (const f of findings) {
    console.log(`  [${f.severity}/${f.status}] ${f.checkCode} — ${f.message.slice(0, 100)}`);
  }
  check("Liste non vide après run", findings.length > 0);

  const runs = await listRuns(companyId, 3);
  check("Historique des runs présent", runs.length >= 1);

  // ── 3. Écritures en attente de validation ──────────────────────────────
  section("Écritures en attente de validation");
  const pending = await listPendingEntries(companyId, {});
  console.log(`  ${pending.length} écriture(s) non validée(s)`);
  for (const e of pending.slice(0, 5)) {
    console.log(`    ${e.entryDate.toISOString().slice(0, 10)} ${e.journal.code} — ${e.label.slice(0, 60)}`);
  }

  // ── 4. Analyse financière ───────────────────────────────────────────────
  section("Analyse financière");
  const analysis = await getFinancialAnalysis(companyId);
  for (const a of analysis.slice(0, 3)) {
    const r = a.ratios;
    console.log(`  ${a.fiscalYear.label} : CA ${Math.round(r.chiffreAffaires).toLocaleString("fr-FR")} F, résultat ${Math.round(r.resultatNet).toLocaleString("fr-FR")} F, trésorerie nette ${Math.round(r.tresorerieNette).toLocaleString("fr-FR")} F`);
  }
  check("Analyse produite pour au moins un exercice", analysis.length > 0);

  // ── 5. Budget ───────────────────────────────────────────────────────────
  section("Budget");
  const budgetLines = await listBudgetLines(companyId);
  const report = await (await import("../src/lib/revision/store")).budgetReport(companyId, fy.id);
  console.log(`  ${budgetLines.length} ligne(s) budgétaire(s), ${report.rows.length} ligne(s) de réalisé/budget`);
  check("Rapport budgétaire calculé", report.rows.length === budgetLines.length || budgetLines.length === 0);

  // ── 6. Clôtures ─────────────────────────────────────────────────────────
  section("Clôtures de période");
  const closes = await listPeriodCloses(companyId);
  console.log(`  ${closes.length} clôture(s) enregistrée(s)`);

  if (!WRITE) {
    console.log("\n(fin — relancer avec --write pour les tests d'écriture)");
  } else {
    // ── 7. Validation d'un lot (journal + jour les moins fournis) ─────────
    section("Validation d'un lot d'écritures");
    const byKey = new Map<string, typeof pending>();
    for (const e of pending) {
      const day = e.entryDate.toISOString().slice(0, 10);
      const key = `${e.journalId}|${day}`;
      const arr = byKey.get(key) ?? [];
      arr.push(e); byKey.set(key, arr);
    }
    const smallest = [...byKey.entries()].sort((a, b) => a[1].length - b[1].length)[0];
    if (smallest) {
      const [key, entries] = smallest;
      const [journalId, day] = key.split("|");
      const d = new Date(`${day}T00:00:00Z`);
      const batch = await validateEntriesBatch(
        { companyId, userId: null },
        { journalId, periodStart: d, periodEnd: d, note: "Lot de test e2e" },
      );
      console.log(`  lot ${batch.id} : ${batch.entryCount} écriture(s) validée(s) (${entries[0].journal.code} du ${day})`);
      const marked = await prisma.journalEntry.count({ where: { validationBatchId: batch.id } });
      check("Écritures marquées validatedAt", marked === batch.entryCount, `${marked}/${batch.entryCount}`);
      const batches = await listValidationBatches(companyId, 5);
      check("Lot visible dans l'historique", batches.some((b) => b.id === batch.id));
    } else {
      console.log("  aucune écriture en attente — test sauté");
    }

    // ── 8. Clôture : doublon refusé + blocage par anomalie ────────────────
    section("Clôture de période");
    const year = fy.endDate.getUTCFullYear();
    const month = fy.endDate.getUTCMonth() + 1;
    const closesBefore = await prisma.periodClose.count({ where: { companyId, year, month } });

    if (closesBefore > 0) {
      try {
        await closePeriod({ companyId, userId: null }, year, month);
        check("Second close refusé", false, "accepté alors que le mois est déjà clôturé");
      } catch {
        check("Second close refusé (doublon)", true);
      }
    } else {
      console.log(`  mois ${month}/${year} non clôturé — test de blocage ci-dessous`);
    }

    // Promotion temporaire d'une alerte en bloquant pour vérifier le refus,
    // puis restauration immédiate.
    const warn = await prisma.revisionFinding.findFirst({
      where: { companyId, status: "OPEN", severity: "WARNING" },
    });
    if (warn) {
      await prisma.revisionFinding.update({ where: { id: warn.id }, data: { severity: "BLOCKING" } });
      try {
        await closePeriod({ companyId, userId: null }, year, month);
        check("Clôture refusée par anomalie bloquante", false, "acceptée malgré un bloquant ouvert");
      } catch (e) {
        check("Clôture refusée par anomalie bloquante", true, `— ${(e as Error).message.slice(0, 70)}`);
      }
      await prisma.revisionFinding.update({ where: { id: warn.id }, data: { severity: "WARNING" } });
      const restored = await prisma.revisionFinding.findUnique({ where: { id: warn.id } });
      check("Anomalie restaurée après le test", restored?.severity === "WARNING");
    } else {
      console.log("  aucune alerte à promouvoir — test de blocage sauté");
    }

    const scope = await blockingFindingsForMonth(companyId, year, month);
    console.log(`  bloquantes sur ${String(month).padStart(2, "0")}/${year} : ${scope.count}`);
  }

  console.log(failures === 0 ? "\n✔ E2E révision : tout est conforme." : `\n✘ ${failures} échec(s).`);
  process.exit(failures === 0 ? 0 : 1);
}

main().finally(() => prisma.$disconnect());
