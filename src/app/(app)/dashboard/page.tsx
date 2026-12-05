import { Suspense } from "react";
import { connection } from "next/server";
import { redirect } from "next/navigation";
import Link from "next/link";
import {
  AlertTriangle, ArrowRight, Banknote, Coins, Landmark, PackageX,
  ReceiptText, TrendingUp, Truck, Wallet, Percent,
} from "lucide-react";
import { getSessionContext, scopeAgencyIds } from "@/lib/session";
import { getSupervision } from "@/lib/supervision";
import { visibleLauncherTiles } from "@/lib/dashboard-launcher";
import { visibleModules } from "@/lib/module-access";
import { MODULES } from "@/lib/nav";
import { SalesChart, DonutChart } from "@/components/charts";
import { DashboardFilters } from "./dashboard-filters";
import { DashboardExport } from "./dashboard-export";
import { DashboardHeader } from "./dashboard-header";
import { DashboardLauncher } from "./dashboard-launcher";
import { DashboardRail, buildRail } from "./dashboard-rail";
import { prisma } from "@/lib/prisma";
import { fcfa } from "@/lib/format";
import { Stat } from "@/components/ui";
import { CompanyOverviewCard } from "@/components/company-overview-card";

export const instant = false;

const STATUS_LABEL: Record<string, string> = {
  DRAFT: "Brouillon", VALIDATED: "Validée", PARTIALLY_PAID: "Partielle", PAID: "Payée",
  CANCELLED: "Annulée", ORDERED: "Commandée", PARTIALLY_RECEIVED: "Réception partielle",
  RECEIVED: "Réceptionnée", INVOICED: "Facturée", REQUESTED: "Demandé", SHIPPED: "En transit",
  UNPAID: "Impayée", PARTIAL: "Partielle",
};

const KIND_HREF: Record<string, string> = {
  Vente: "/ventes", Achat: "/achats", Transfert: "/stocks", "Facture fournisseur": "/achats",
};

function KpiTile({ label, value, sub, variation, icon }: {
  label: string; value: string; sub?: string; variation?: number | null;
  icon: typeof Wallet;
}) {
  return (
    <Stat
      label={label}
      value={value}
      sub={variation === undefined ? sub : undefined}
      delta={
        variation === undefined ? undefined
        : variation === null ? { direction: "flat", label: "— vs période préc." }
        : { direction: variation >= 0 ? "up" : "down", label: `${Math.abs(variation)} % vs période préc.` }
      }
      icon={icon}
    />
  );
}

const RESULT_COLORS = ["#12B886", "#4F46E5", "#0e9384", "#6d4fc2", "#F59F00", "#64748b"];

export default async function DashboardPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await connection();
  const ctx = await getSessionContext();
  if (!ctx) redirect("/connexion");
  if (!ctx.can("reports", "view")) redirect("/espace");
  const params = await searchParams;
  const str = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? null;

  const agencyIds = scopeAgencyIds(ctx);
  const typeFilter = str(params.type);
  const data = await getSupervision(ctx.companyId!, {
    agencyIds,
    agencyFilter: str(params.agence),
    period: str(params.periode),
  });

  const [agencies, company, docHeaderSetting] = await Promise.all([
    ctx?.agencyIds.length
      ? prisma.agency.findMany({ where: { id: { in: ctx.agencyIds }, isActive: true }, select: { id: true, name: true, code: true }, orderBy: { code: "asc" } })
      : Promise.resolve([]),
    prisma.company.findUnique({ where: { id: ctx.companyId! } }),
    prisma.companySetting.findUnique({ where: { companyId_key: { companyId: ctx.companyId!, key: "document.header" } } }),
  ]);

  const k = data?.kpis;
  const flux = typeFilter ? data.flux.filter((f) => f.kind === typeFilter) : data.flux;

  // Barres « Résultat par agence » — marge rapportée à l'échelle max
  const resultRows = data.resultByAgency;
  const maxAbs = Math.max(1, ...resultRows.map((r) => Math.abs(r.marge)));

  const donutRows = data.caByAgency.map((a) => ({
    label: `${a.code} — ${a.name}`, value: a.value, share: a.share,
  }));

  // Lanceur : tuiles filtrées par les droits effectifs de l'utilisateur.
  const tiles = visibleLauncherTiles((module, action) => ctx.can(module, action));

  // Barre de menu supérieure : mêmes raccourcis que la navigation latérale,
  // limités aux écrans réellement accessibles (miroir des gardes serveur).
  const access = await visibleModules(ctx);
  const menu = MODULES
    .filter((m) => m.key !== "espace" && access.has(m.key))
    .map((m) => ({ href: m.href, label: m.label }));

  const railItems = k ? buildRail({
    ca: k.ca,
    achats: k.achats,
    encaissements: k.encaissements,
    receivable: k.receivable,
    payable: k.payable,
    stockValue: k.stockValue,
    treasury: k.treasury,
    pending: k.pending,
    marge: k.marge,
    quantity: k.quantity,
    expenses: k.expenses,
  }) : [];

  return (
    <div className="page-stack" style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      {/* Barre de menu + bandeau d'accueil (marque + recherche globale) */}
      <DashboardHeader
        brand={company?.name ?? "AZsellpro+"}
        subtitle={company?.legalForm ? `${company.legalForm} · ERP multi-agences` : "ERP multi-agences"}
        logoUrl={company?.logoUrl ?? null}
        menu={menu}
      />

      {/* Accueil : rail d'indicateurs (gauche) + lanceur d'écrans (droite) */}
      <section className="home-layout">
        <DashboardRail
          items={railItems}
          footer={
            <div className="kpi-rail-period">
              <span>Période</span>
              <b>{data?.period}</b>
            </div>
          }
        />

        <div className="home-launcher card">
          <header className="card-head">
            <div>
              <h2>Accès rapides</h2>
              <p>Tous les processus métier du périmètre</p>
            </div>
            <Link className="head-link" href="/espace">Mon espace →</Link>
          </header>
          <div className="card-body">
            <DashboardLauncher tiles={tiles} />
          </div>
        </div>
      </section>

      <header className="page-head">
        <div>
          <span className="eyebrow">Supervision centrale · {data?.period}</span>
          <h1>Tableau de bord</h1>
          <p>Indicateurs commerciaux, rentabilité par agence et alertes du réseau.</p>
        </div>
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <Suspense>
            <DashboardFilters agencies={agencies} canChooseAgency={ctx?.profile.scope === "all"} />
          </Suspense>
          <DashboardExport rows={flux} period={data?.period ?? ""} />
        </div>
      </header>

      {company && (
        <CompanyOverviewCard
          company={{
            name: company.name,
            legalForm: company.legalForm,
            taxId: company.taxId,
            rccm: company.rccm,
            shareCapital: company.shareCapital != null ? Number(company.shareCapital) : null,
            address: company.address,
            phone: company.phone,
            email: company.email,
            logoUrl: company.logoUrl,
            currency: company.currency,
            country: company.country,
          }}
          documentHeader={typeof docHeaderSetting?.value === "string" && docHeaderSetting.value.trim() ? docHeaderSetting.value.trim() : null}
          canEditCompany={ctx.can("administration", "edit")}
          agenciesCount={agencies.length}
        />
      )}

      {data && k && (
        <>
          {/* 5 KPI avec variation */}
          <section className="grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))" }}>
            <KpiTile label="Chiffre d'affaires" value={fcfa(k.ca.value, true)} variation={data.variations.ca} icon={TrendingUp} />
            <KpiTile label="Marge commerciale" value={fcfa(k.marge, true)} variation={data.variations.marge} icon={Percent} />
            <KpiTile label="Créances clients" value={fcfa(k.receivable, true)} sub="encours non soldé" icon={ReceiptText} />
            <KpiTile label="Dettes fournisseurs" value={fcfa(k.payable, true)} sub="factures non soldées" icon={Wallet} />
            <KpiTile label="Trésorerie" value={fcfa(k.treasury, true)} sub="soldes des comptes bancaires" icon={Landmark} />
            <KpiTile label="Charges" value={fcfa(k.expenses.value, true)} sub={`${k.expenses.count} sortie(s) de caisse / banque`} icon={Coins} />
          </section>

          <section className="grid grid-main">
            {/* Aires : ventes vs achats 6 mois */}
            <article className="card">
              <header className="card-head">
                <div>
                  <h2>Ventes et achats</h2>
                  <p>6 derniers mois — millions de FCFA</p>
                </div>
                <div className="legend">
                  <span className="legend-item"><i style={{ background: "#4f46e5" }} /> Ventes</span>
                  <span className="legend-item"><i style={{ background: "#0e9384" }} /> Achats</span>
                </div>
              </header>
              <SalesChart data={data.monthlySeries} />
            </article>

            {/* Donut : CA par agence */}
            <article className="card">
              <header className="card-head">
                <div>
                  <h2>Chiffre d&apos;affaires par agence</h2>
                  <p>{data.period} — répartition du CA</p>
                </div>
              </header>
              <div className="card-body" style={{ display: "flex", flexDirection: "column", gap: 14, alignItems: "center" }}>
                <DonutChart data={donutRows.map((d) => ({ label: d.label, value: d.value, share: d.share }))} />
                <div style={{ width: "100%", display: "flex", flexDirection: "column", gap: 8 }}>
                  {data.caByAgency.map((a, i) => (
                    <div key={a.code} style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12 }}>
                      <i style={{ width: 10, height: 10, borderRadius: 3, background: RESULT_COLORS[i % RESULT_COLORS.length], flexShrink: 0 }} />
                      <span className="cell-strong" style={{ flex: 1 }}>{a.code}</span>
                      <span className="cell-muted num">{a.share} %</span>
                      <span className="num" style={{ fontWeight: 650, minWidth: 90, textAlign: "right" }}>{fcfa(a.value, true)}</span>
                    </div>
                  ))}
                  {data.caByAgency.length === 0 && <p style={{ color: "var(--muted)", fontSize: 12, textAlign: "center" }}>Aucune vente sur la période.</p>}
                </div>
              </div>
            </article>
          </section>

          <section className="grid grid-main">
            {/* Barres horizontales : résultat (marge) par agence */}
            <article className="card">
              <header className="card-head">
                <div>
                  <h2>Résultat par agence</h2>
                  <p>Marge commerciale — CA moins coût des marchandises vendues</p>
                </div>
              </header>
              <div className="card-body" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                {resultRows.map((r, i) => {
                  const w = Math.max(2, (Math.abs(r.marge) / maxAbs) * 100);
                  const neg = r.marge < 0;
                  return (
                    <div key={r.code}>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: 5 }}>
                        <b style={{ color: "var(--ink-2)", fontSize: 12.5, fontWeight: 640 }}>{r.code} — {r.name}</b>
                        <span className="num" style={{ fontSize: 12.5, fontWeight: 750, color: neg ? "var(--red)" : "var(--green)" }}>
                          {neg ? "−" : ""}{fcfa(Math.abs(r.marge), true)}
                        </span>
                      </div>
                      <div className="meter">
                        <i style={{
                          width: `${w}%`,
                          background: neg ? "linear-gradient(90deg,#dc2626,#f87171)" : RESULT_COLORS[i % RESULT_COLORS.length],
                        }} />
                      </div>
                      <small style={{ color: "var(--faint)", fontSize: 10.5 }}>CA {fcfa(r.ca, true)}</small>
                    </div>
                  );
                })}
                {resultRows.length === 0 && <p style={{ color: "var(--muted)", fontSize: 12, textAlign: "center" }}>Aucune vente sur la période.</p>}
              </div>
            </article>

            {/* Alertes cliquables */}
            <article className="card">
              <header className="card-head">
                <div>
                  <h2>Alertes</h2>
                  <p>Points d&apos;attention du périmètre</p>
                </div>
                <Link className="head-link" href="/validation">Centre de validation →</Link>
              </header>
              <div className="card-body" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                {data.alerts.ruptures.length > 0 && (
                  <Link href="/stocks" className="alert-item" style={{ textDecoration: "none" }}>
                    <span className="alert-icon red"><PackageX size={15} /></span>
                    <div>
                      <b>{data.alerts.ruptures.length} article(s) en rupture</b>
                      <small>{data.alerts.ruptures.slice(0, 3).map((r) => `${r.sku} (${r.agency})`).join(" · ")}{data.alerts.ruptures.length > 3 ? "…" : ""}</small>
                    </div>
                    <ArrowRight size={14} style={{ marginLeft: "auto", color: "var(--faint)" }} />
                  </Link>
                )}
                {data.alerts.sousSeuilCount > 0 && (
                  <Link href="/stocks" className="alert-item" style={{ textDecoration: "none" }}>
                    <span className="alert-icon amber"><AlertTriangle size={15} /></span>
                    <div>
                      <b>{data.alerts.sousSeuilCount} article(s) sous le seuil</b>
                      <small>Niveaux à surveiller pour le réapprovisionnement.</small>
                    </div>
                    <ArrowRight size={14} style={{ marginLeft: "auto", color: "var(--faint)" }} />
                  </Link>
                )}
                {data.alerts.overdue.length > 0 && (
                  <Link href="/ventes" className="alert-item" style={{ textDecoration: "none" }}>
                    <span className="alert-icon amber"><ReceiptText size={15} /></span>
                    <div>
                      <b>{data.alerts.overdue.length} facture(s) échue(s) impayée(s)</b>
                      <small>{data.alerts.overdue.slice(0, 2).map((o) => `${o.ref} — ${fcfa(o.total - o.paid, true)}`).join(" · ")}</small>
                    </div>
                    <ArrowRight size={14} style={{ marginLeft: "auto", color: "var(--faint)" }} />
                  </Link>
                )}
                {data.alerts.transit.length > 0 && (
                  <Link href="/stocks" className="alert-item" style={{ textDecoration: "none" }}>
                    <span className="alert-icon blue"><Truck size={15} /></span>
                    <div>
                      <b>{data.alerts.transit.length} transfert(s) en transit</b>
                      <small>{data.alerts.transit.slice(0, 3).map((t) => `${t.ref} ${t.route}`).join(" · ")}</small>
                    </div>
                    <ArrowRight size={14} style={{ marginLeft: "auto", color: "var(--faint)" }} />
                  </Link>
                )}
                {data.counts.openSessions > 0 && (
                  <Link href="/caisses" className="alert-item" style={{ textDecoration: "none" }}>
                    <span className="alert-icon blue"><Banknote size={15} /></span>
                    <div>
                      <b>{data.counts.openSessions} caisse(s) ouverte(s)</b>
                      <small>Sessions en cours — penser à la clôture.</small>
                    </div>
                    <ArrowRight size={14} style={{ marginLeft: "auto", color: "var(--faint)" }} />
                  </Link>
                )}
                {data.alerts.ruptures.length === 0 && data.alerts.sousSeuilCount === 0 && data.alerts.overdue.length === 0 && data.alerts.transit.length === 0 && data.counts.openSessions === 0 && (
                  <div className="alert-item">
                    <span className="alert-icon green"><ArrowRight size={15} /></span>
                    <div>
                      <b>Aucune alerte</b>
                      <small>Le réseau tourne sans point d&apos;attention.</small>
                    </div>
                  </div>
                )}
              </div>
            </article>
          </section>

          <section className="grid grid-main">
            {/* Articles les plus vendus */}
            <article className="card">
              <header className="card-head">
                <div>
                  <h2>Articles les plus vendus</h2>
                  <p>{data.period} — quantité, chiffre d&apos;affaires et marge</p>
                </div>
              </header>
              <div className="table-wrap" style={{ marginTop: 8 }}>
                <table className="tbl">
                  <thead><tr><th>Article</th><th className="num">Quantité</th><th className="num">CA</th><th className="num">Marge</th></tr></thead>
                  <tbody>
                    {data.topItems.map((t, i) => (
                      <tr key={i}>
                        <td className="cell-strong" style={{ fontSize: 12 }}>{t.name}</td>
                        <td className="num">{t.quantity}</td>
                        <td className="num cell-strong">{fcfa(t.total, true)}</td>
                        <td className="num" style={{ color: t.marge >= 0 ? "var(--green)" : "var(--red)" }}>{fcfa(t.marge, true)}</td>
                      </tr>
                    ))}
                    {data.topItems.length === 0 && (
                      <tr><td colSpan={4} style={{ textAlign: "center", padding: 24, color: "var(--muted)" }}>Aucune vente sur la période.</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
            </article>

            {/* Dernières opérations */}
            <article className="card">
              <header className="card-head">
                <div>
                  <h2>Dernières opérations</h2>
                  <p>{typeFilter ? `Filtre : ${typeFilter}` : "Flux multi-modules — ventes, transferts, achats"}</p>
                </div>
              </header>
              <div className="table-wrap" style={{ marginTop: 8, maxHeight: 420, overflowY: "auto" }}>
                <table className="tbl">
                  <thead><tr><th>Type</th><th>Référence</th><th>Description</th><th>Agence</th><th className="num">Montant</th><th>Statut</th></tr></thead>
                  <tbody>
                    {flux.map((f, i) => (
                      <tr key={`${f.kind}-${f.ref}-${i}`}>
                        <td><Link href={KIND_HREF[f.kind] ?? "/dashboard"} className="pill gray" style={{ textDecoration: "none" }}><i />{f.kind}</Link></td>
                        <td className="cell-strong num">{f.ref}</td>
                        <td className="cell-muted" style={{ fontSize: 12 }}>{f.label}</td>
                        <td className="cell-muted">{f.agency || "—"}</td>
                        <td className="num cell-strong">{f.amount != null ? fcfa(f.amount, true) : "—"}</td>
                        <td className="cell-muted" style={{ fontSize: 11 }}>{STATUS_LABEL[f.status] ?? f.status}</td>
                      </tr>
                    ))}
                    {flux.length === 0 && (
                      <tr><td colSpan={6} style={{ textAlign: "center", padding: 24, color: "var(--muted)" }}>Aucune opération{typeFilter ? ` de type « ${typeFilter} »` : ""}.</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
            </article>
          </section>
        </>
      )}
    </div>
  );
}
