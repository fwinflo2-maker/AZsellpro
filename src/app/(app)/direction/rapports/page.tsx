import { connection } from "next/server";
import { redirect } from "next/navigation";
import { getSessionContext, scopeAgencyIds } from "@/lib/session";
import { canAccessDirection, directionSynthesis, directionReceivablesPayables, agencyComparison, isAgencyDirector } from "@/lib/direction";
import { getReportsData } from "@/lib/reports";
import { DirectionTabs } from "../direction-tabs";
import { DirectionRapportsClient } from "./rapports-client";
import { Eye, FileDown, FileText } from "lucide-react";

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
        ["Chiffre d'affaires HT", synth.kpis.ca],
        ["Marge commerciale", synth.kpis.marge],
        ["Créances clients", synth.kpis.receivable],
        ["Dettes fournisseurs", synth.kpis.payable],
        ["Trésorerie", synth.kpis.treasury],
        ["Stock valorisé", synth.kpis.stockValue],
      ],
    },
    agences: {
      title: `Performance par agence — ${synth.period}`,
      headers: ["Agence", "Code", "CA HT", "Marge", "Factures"],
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
      headers: ["Agence", "CA HT", "Factures", "Stock (qté)", "Stock (valeur)", "Créances", "Caisse"],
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
          <p>Rapport de gestion complet et extractions thématiques (PDF, CSV, impression).</p>
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          {PERIODS.map(([key, label]) => (
            <a key={key} className={`btn btn-sm ${(periode ?? "month") === key ? "btn-primary" : "btn-secondary"}`}
              href={`/direction/rapports?periode=${key}`}>{label}</a>
          ))}
        </div>
      </header>

      <article className="card" style={{ padding: "18px 20px", display: "flex", gap: 18, alignItems: "center", flexWrap: "wrap", borderLeft: "4px solid var(--accent, #4338ca)" }}>
        <FileText size={34} style={{ color: "var(--accent, #4338ca)", flexShrink: 0 }} />
        <div style={{ flex: 1, minWidth: 260 }}>
          <div className="cell-strong" style={{ fontSize: 15 }}>Rapport de gestion — Direction générale</div>
          <small className="cell-muted">
            Document PDF complet calculé par le serveur ({synth.period}) : synthèse et analyse commentée, activité commerciale,
            compte de résultat SYSCOHADA (SIG, période précédente), performance du réseau, trésorerie et prévision à 30 jours,
            balance âgée, stocks (CMUP), alertes, visas DAF / DG.
          </small>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <a className="btn btn-primary" href={`/api/rapports/direction?periode=${periode ?? "month"}`} download>
            <FileDown size={14} /> Télécharger le rapport
          </a>
          <a className="btn btn-secondary" href={`/api/rapports/direction?periode=${periode ?? "month"}&inline=1`} target="_blank" rel="noreferrer">
            <Eye size={14} /> Aperçu
          </a>
        </div>
      </article>

      <DirectionRapportsClient bundles={bundles} />
    </div>
  );
}
