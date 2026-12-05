import { connection } from "next/server";
import { redirect } from "next/navigation";
import { getSessionContext, scopeAgencyIds } from "@/lib/session";
import { canAccessDirection, directionSynthesis, directionReceivablesPayables, agencyComparison, isAgencyDirector } from "@/lib/direction";
import { getReportsData } from "@/lib/reports";
import { DirectionTabs } from "../direction-tabs";
import { DirectionRapportsClient } from "./rapports-client";

export const instant = false;

const PERIODS = [["month", "Mois"], ["quarter", "Trimestre"], ["year", "Année"], ["all", "Tout"]] as const;

export default async function DirectionRapportsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await connection();
  const ctx = await getSessionContext();
  if (!ctx) redirect("/connexion");
  if (!canAccessDirection(ctx)) redirect("/dashboard");

  const params = await searchParams;
  const str = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? null;
  const periode = str(params.periode);
  const agencyIds = scopeAgencyIds(ctx);

  const [synth, agencies, aged, reports] = await Promise.all([
    directionSynthesis(ctx.companyId!, agencyIds, periode),
    agencyComparison(ctx.companyId!, agencyIds, periode),
    directionReceivablesPayables(ctx.companyId!, agencyIds),
    getReportsData(ctx.companyId!, agencyIds, periode),
  ]);

  const TYPE_LABEL: Record<string, string> = {
    QUOTE: "Devis", ORDER: "Commandes", DELIVERY: "Livraisons", INVOICE: "Factures", CREDIT_NOTE: "Avoirs",
  };

  // Jeu de rapports prêts à l'export (CSV côté client ; PDF via impression).
  const bundles = {
    synthese: {
      title: `Synthèse consolidée — ${synth.period}`,
      headers: ["Indicateur", "Valeur"],
      rows: [
        ["Chiffre d'affaires", synth.kpis.ca],
        ["Marge commerciale", synth.kpis.marge],
        ["Créances clients", synth.kpis.receivable],
        ["Dettes fournisseurs", synth.kpis.payable],
        ["Trésorerie", synth.kpis.treasury],
        ["Stock valorisé", synth.kpis.stockValue],
      ],
    },
    agences: {
      title: `Performance par agence — ${synth.period}`,
      headers: ["Agence", "Code", "CA", "Marge", "Factures"],
      rows: synth.byAgency.map((a) => [a.name, a.code, a.ca, a.marge, a.invoices]),
    },
    balanceAgee: {
      title: "Balance âgée clients et fournisseurs",
      headers: ["Type", "Tranche", "Montant"],
      rows: [
        ...aged.clientAging.map((b) => ["Client", b.bucket, b.amount] as (string | number)[]),
        ...aged.supplierAging.map((b) => ["Fournisseur", b.bucket, b.amount] as (string | number)[]),
      ],
    },
    topImpayes: {
      title: "Plus gros impayés",
      headers: ["Type", "Référence", "Tiers", "Agence", "Échéance", "Reste", "Retard (j)"],
      rows: aged.topDebts.map((d) => [
        d.kind === "client" ? "Client" : "Fournisseur", d.ref, d.name, d.agency,
        d.due ? d.due.toISOString().slice(0, 10) : "", d.remaining, d.daysLate,
      ]),
    },
    volumes: {
      title: `Volume documentaire — ${reports.period}`,
      headers: ["Type", "Nombre"],
      rows: reports.docCounts.map((d) => [TYPE_LABEL[d.type] ?? d.type, d.count]),
    },
    comparaisonAgences: {
      title: `Comparaison des agences — ${synth.period}`,
      headers: ["Agence", "CA", "Factures", "Stock (qté)", "Stock (valeur)", "Créances", "Caisse"],
      rows: agencies.map((a) => [a.name, a.ca, a.invoices, a.stockQty, a.stockValue, a.receivable, a.cash]),
    },
  };

  return (
    <div className="page-stack" style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <DirectionTabs showTeam={isAgencyDirector(ctx)} />
      <header className="page-head">
        <div>
          <span className="eyebrow">Direction générale · rapports</span>
          <h1>Rapports prédéfinis</h1>
          <p>Données consolidées exportables en CSV et imprimables en PDF (via le navigateur).</p>
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          {PERIODS.map(([key, label]) => (
            <a key={key} className={`btn btn-sm ${(periode ?? "month") === key ? "btn-primary" : "btn-secondary"}`}
              href={`/direction/rapports?periode=${key}`}>{label}</a>
          ))}
        </div>
      </header>
      <DirectionRapportsClient bundles={bundles} />
    </div>
  );
}
