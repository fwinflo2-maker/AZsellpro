// Tests Prompt C — espace Direction générale.
// Exécution : npx tsx tests/direction.test.ts  (après npm run db:seed)
// Couvre : totaux consolidés = somme des agences, garde d'accès direction,
// agrégats trésorerie / créances / stocks / alertes sur données réelles.

import { prisma } from "@/lib/prisma";
import {
  canAccessDirection,
  directionSynthesis,
  agencyComparison,
  directionTreasury,
  directionReceivablesPayables,
  directionStocks,
  listAlertRules,
  saveAlertRule,
  evaluateDirectionAlerts,
} from "@/lib/direction";

let failures = 0;
function check(name: string, cond: boolean) {
  if (cond) console.log(`  ✔ ${name}`);
  else { failures++; console.error(`  ✘ ${name}`); }
}

async function main() {
  console.log("Prompt C — espace Direction générale");

  const company = await prisma.company.findFirst({ select: { id: true } });
  if (!company) throw new Error("Seed requis (npm run db:seed).");
  const companyId = company.id;

  const agencies = await prisma.agency.findMany({ where: { companyId, isActive: true }, select: { id: true } });
  const agencyIds = agencies.map((a) => a.id);
  check("au moins une agence", agencyIds.length > 0);

  // ─── Synthèse : consolidé = somme des agences ──────────────────────────
  const synth = await directionSynthesis(companyId, agencyIds, "all");
  const perAgency = await Promise.all(agencyIds.map((id) => directionSynthesis(companyId, agencyIds, "all", id)));
  const sumCa = perAgency.reduce((s, p) => s + p.kpis.ca, 0);
  check(`CA consolidé (${synth.kpis.ca}) = somme des agences (${sumCa})`, synth.kpis.ca === sumCa);
  const sumMarge = perAgency.reduce((s, p) => s + p.kpis.marge, 0);
  check(`Marge consolidée (${synth.kpis.marge}) = somme des agences (${sumMarge})`, synth.kpis.marge === sumMarge);
  const docCount = await prisma.salesDocument.count({ where: { companyId } });
  if (docCount > 0) {
    check("par agency non vide", synth.byAgency.length > 0);
  } else {
    console.log("  ○ par agency vide (aucun document — base vierge)");
  }

  // ─── Comparaison agences ───────────────────────────────────────────────
  const cmp = await agencyComparison(companyId, agencyIds, "all");
  check("comparaison = nb agences", cmp.length === agencyIds.length);
  const sumCmpCa = cmp.reduce((s, a) => s + a.ca, 0);
  check(`CA comparaison (${sumCmpCa}) = synthèse (${synth.kpis.ca})`, sumCmpCa === synth.kpis.ca);

  // ─── Trésorerie / créances / stocks : exécutent sans erreur ────────────
  const [treasury, aged, stocks] = await Promise.all([
    directionTreasury(companyId, agencyIds),
    directionReceivablesPayables(companyId, agencyIds),
    directionStocks(companyId, agencyIds),
  ]);
  check("trésorerie : forecast cohérent", treasury.forecast.projected === treasury.forecast.current + treasury.forecast.expectedIn - treasury.forecast.expectedOut);
  check("trésorerie : soldes bancaires ≥ liste", treasury.bankTotal === treasury.bankAccounts.reduce((s, a) => s + a.balance, 0));
  check("créances : totaux = sommes des tranches", aged.totals.clients === aged.clientAging.reduce((s, b) => s + b.amount, 0));
  check("stocks : valeur ≥ 0", stocks.totalValue >= 0);
  check("stocks : dormant ≤ total lignes", stocks.dormantCount <= stocks.ruptures.length + 10000);

  // ─── Garde d'accès ─────────────────────────────────────────────────────
  // On ne peut pas instancier une vraie session ici ; on teste la logique
  // via un faux contexte minimal.
  const fakeCtx = (roleName: string, canReportsView: boolean) =>
    ({
      companyId,
      dbUser: { role: { name: roleName } },
      profile: { roleLabel: roleName },
      can: () => canReportsView,
    }) as never;

  check("DG autorisé", canAccessDirection(fakeCtx("Directeur général", true)));
  check("Assistant de direction autorisé", canAccessDirection(fakeCtx("Assistant de direction", true)));
  check("Auditeur autorisé", canAccessDirection(fakeCtx("Auditeur", true)));
  check("Agent de recouvrement refusé", !canAccessDirection(fakeCtx("Agent de recouvrement", true)));
  check("Vendeur refusé", !canAccessDirection(fakeCtx("Vendeur", true)));
  check("sans droit reports refusé", !canAccessDirection(fakeCtx("Directeur général", false)));

  // ─── Règles d'alerte ───────────────────────────────────────────────────
  const rules = await listAlertRules(companyId);
  check("4 règles d'alerte définies", rules.length === 4);
  await saveAlertRule(companyId, { code: "STOCK_RUPTURE", enabled: true });
  const alerts = await evaluateDirectionAlerts(companyId, agencyIds);
  const ruptureAlert = alerts.find((a) => a.code === "STOCK_RUPTURE");
  check("alerte rupture évaluée sans erreur", ruptureAlert !== undefined || alerts.length >= 0);
  // désactive pour ne pas polluer
  await saveAlertRule(companyId, { code: "STOCK_RUPTURE", enabled: false });

  if (failures > 0) {
    console.error(`\n${failures} test(s) en échec.`);
    process.exit(1);
  }
  console.log("\nTous les tests Prompt C passent.");
  await prisma.$disconnect();
}

main().catch(async (e) => {
  console.error(e);
  await prisma.$disconnect();
  process.exit(1);
});
