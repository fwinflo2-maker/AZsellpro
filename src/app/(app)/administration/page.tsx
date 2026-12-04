import Link from "next/link";
import { connection } from "next/server";
import { redirect } from "next/navigation";
import { AlertTriangle, Database, HardDrive, Server, ShieldAlert } from "lucide-react";
import { getSessionContext } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { Card } from "@/components/ui";
import { minutesAgo, fcfa } from "@/lib/format";
import { getSupervision } from "@/lib/supervision";
import { SalesChart, DonutChart } from "@/components/charts";
import { CompanyOverviewCard } from "@/components/company-overview-card";
import { AdminTabs } from "./admin-tabs";

export const instant = false;

export default async function AdministrationPage() {
  await connection();
  const ctx = await getSessionContext();
  if (!ctx) redirect("/connexion");
  if (!ctx.can("administration", "view")) redirect("/dashboard");
  const companyId = ctx.companyId!;

  const since15 = minutesAgo(15);
  const since24h = minutesAgo(24 * 60);

  const agencyIds = await prisma.agency.findMany({ where: { companyId }, select: { id: true } });
  const agencyIdList = agencyIds.map((a) => a.id);

  const [
    company,
    docHeaderSetting,
    agencies,
    users,
    connected,
    pendingDocs,
    pendingTransfers,
    openSessions,
    failedLogins,
    modulesActifs,
    roles,
    recentAudit,
    recentLogins,
    sup,
  ] = await Promise.all([
    prisma.company.findUnique({ where: { id: companyId } }),
    prisma.companySetting.findUnique({ where: { companyId_key: { companyId, key: "document.header" } } }),
    prisma.agency.groupBy({ by: ["type", "isActive"], where: { companyId }, _count: true }),
    prisma.user.count({ where: { companyId } }),
    prisma.user.count({ where: { companyId, isActive: true, lastLoginAt: { gte: since15 } } }),
    prisma.salesDocument.count({ where: { companyId, status: "DRAFT" } }),
    prisma.stockTransfer.count({ where: { companyId, status: { in: ["REQUESTED", "VALIDATED", "SHIPPED"] } } }),
    prisma.cashSession.count({ where: { status: "OPEN", register: { agencyId: { in: agencyIdList } } } }),
    prisma.auditLog.count({ where: { companyId, action: "login_failed", createdAt: { gte: since24h } } }),
    prisma.rolePermission.findMany({ where: { role: { OR: [{ companyId }, { companyId: null }] } }, select: { module: true }, distinct: ["module"] }),
    prisma.role.count({ where: { OR: [{ companyId }, { companyId: null }] } }),
    prisma.auditLog.findMany({ where: { companyId }, orderBy: { createdAt: "desc" }, take: 12 }),
    prisma.auditLog.findMany({ where: { companyId, action: "login" }, orderBy: { createdAt: "desc" }, take: 8 }),
    ctx.can("reports", "view")
      ? getSupervision(companyId, { agencyIds: agencyIdList, period: "month" })
      : Promise.resolve(null),
  ]);

  const agencyCount = (t: string, active = true) =>
    agencies.filter((a) => a.type === t && a.isActive === active).reduce((s, a) => s + a._count, 0);
  const pendingOps = pendingDocs + pendingTransfers + openSessions;

  const statusCards = [
    { icon: Server, label: "Serveur applicatif", value: "Opérationnel", tone: "green" as const, hint: "Next.js 16 · Turbopack" },
    { icon: Database, label: "Base de données", value: "Connectée", tone: "green" as const, hint: "MySQL · schéma à jour" },
    { icon: HardDrive, label: "Sauvegardes", value: "Non configurées", tone: "amber" as const, hint: "À planifier (mysqldump programmé)" },
    { icon: ShieldAlert, label: "Alertes sécurité", value: `${failedLogins} échec(s)/24 h`, tone: failedLogins > 5 ? ("red" as const) : ("blue" as const), hint: "Tentatives de connexion refusées" },
  ];

  return (
    <div className="page-stack" style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <AdminTabs />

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
          agenciesCount={agencyIdList.length}
        />
      )}

      <section className="grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 14 }}>
        {[
          { label: "Agences actives", value: agencyCount("AGENCE"), hint: `${agencyCount("AGENCE", false)} inactive(s)` },
          { label: "Dépôts", value: agencyCount("DEPOT"), hint: "sites de stockage" },
          { label: "Points de vente", value: agencyCount("POINT_OF_SALE"), hint: "caisses comptoir" },
          { label: "Utilisateurs", value: users, hint: `${connected} actif(s) < 15 min` },
          { label: "Opérations en attente", value: pendingOps, hint: `${pendingDocs} brouillons · ${pendingTransfers} transferts · ${openSessions} caisses` },
          { label: "Modules configurés", value: modulesActifs.length, hint: `${roles} profils de droits` },
        ].map((s) => (
          <div className="card" key={s.label} style={{ padding: "16px 18px" }}>
            <div style={{ fontSize: 11.5, color: "var(--muted)", fontWeight: 600 }}>{s.label}</div>
            <div className="num" style={{ fontSize: 24, fontWeight: 800, color: "var(--ink)", marginTop: 6, letterSpacing: "-0.02em" }}>{s.value}</div>
            <div style={{ fontSize: 10.5, color: "var(--faint)", marginTop: 3 }}>{s.hint}</div>
          </div>
        ))}
      </section>

      <section className="grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))" }}>
        {statusCards.map((s) => (
          <div className="card" key={s.label} style={{ padding: "16px 18px", display: "flex", gap: 13, alignItems: "flex-start" }}>
            <span className={`ft-icon`} style={{ color: `var(--${s.tone === "green" ? "green" : s.tone === "red" ? "red" : s.tone === "amber" ? "amber" : "accent"})`, background: `var(--${s.tone === "green" ? "green" : s.tone === "red" ? "red" : s.tone === "amber" ? "amber" : "accent"}-soft)` }}>
              <s.icon size={17} strokeWidth={1.9} />
            </span>
            <div>
              <div style={{ fontSize: 11.5, color: "var(--muted)", fontWeight: 600 }}>{s.label}</div>
              <div style={{ fontSize: 15, fontWeight: 750, color: "var(--ink)", marginTop: 2 }}>{s.value}</div>
              <div style={{ fontSize: 10.5, color: "var(--faint)", marginTop: 2 }}>{s.hint}</div>
            </div>
          </div>
        ))}
      </section>

      {sup && (
        <section style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          <div>
            <h2 style={{ fontSize: 15, fontWeight: 750, color: "var(--ink)" }}>Supervision métier — {sup.period}</h2>
            <p style={{ fontSize: 12, color: "var(--muted)", marginTop: 2 }}>Indicateurs consolidés de l&apos;ensemble du réseau.</p>
          </div>
          <section className="grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 14 }}>
            {[
              { label: "Chiffre d'affaires", value: fcfa(sup.kpis.ca.value, true), hint: `${sup.kpis.ca.count} facture(s)` },
              { label: "Marge commerciale", value: fcfa(sup.kpis.marge, true), hint: "CA − coût des ventes" },
              { label: "Créances clients", value: fcfa(sup.kpis.receivable, true), hint: "encours non soldé" },
              { label: "Dettes fournisseurs", value: fcfa(sup.kpis.payable, true), hint: "factures non soldées" },
              { label: "Trésorerie", value: fcfa(sup.kpis.treasury, true), hint: "soldes bancaires" },
            ].map((s) => (
              <div className="card" key={s.label} style={{ padding: "14px 16px" }}>
                <div style={{ fontSize: 11.5, color: "var(--muted)", fontWeight: 600 }}>{s.label}</div>
                <div className="num" style={{ fontSize: 20, fontWeight: 800, color: "var(--ink)", marginTop: 5 }}>{s.value}</div>
                <div style={{ fontSize: 10.5, color: "var(--faint)", marginTop: 3 }}>{s.hint}</div>
              </div>
            ))}
          </section>
          <section className="grid grid-main">
            <Card title="Ventes et achats" subtitle="6 derniers mois — millions de FCFA">
              <SalesChart data={sup.monthlySeries} />
            </Card>
            <Card title="CA par agence" subtitle="Répartition sur la période">
              <div style={{ display: "flex", flexDirection: "column", gap: 14, alignItems: "center" }}>
                <DonutChart data={sup.caByAgency.map((a) => ({ label: `${a.code} — ${a.name}`, value: a.value, share: a.share }))} />
                <div style={{ width: "100%", display: "flex", flexDirection: "column", gap: 8 }}>
                  {sup.caByAgency.map((a, i) => (
                    <div key={a.code} style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12 }}>
                      <i style={{ width: 10, height: 10, borderRadius: 3, background: ["#4f46e5", "#0e9384", "#6d4fc2", "#f59f00", "#e5484d", "#64748b"][i % 6], flexShrink: 0 }} />
                      <span className="cell-strong" style={{ flex: 1 }}>{a.code} — {a.name}</span>
                      <span className="cell-muted num">{a.share} %</span>
                      <span className="num" style={{ fontWeight: 650, minWidth: 80, textAlign: "right" }}>{fcfa(a.value, true)}</span>
                    </div>
                  ))}
                </div>
              </div>
            </Card>
          </section>
        </section>
      )}

      <section className="grid grid-main">
        <Card title="Opérations en attente" subtitle="Files de validation et sessions ouvertes">
          <div className="list-row"><span>Documents brouillons</span><b className="num">{pendingDocs}</b></div>
          <div className="list-row"><span>Transferts en cours</span><b className="num">{pendingTransfers}</b></div>
          <div className="list-row"><span>Sessions de caisse ouvertes</span><b className="num">{openSessions}</b></div>
          <div className="list-row" style={{ borderBottom: 0 }}><span><b>Total en attente</b></span><b className="num" style={{ color: "var(--accent-strong)" }}>{pendingOps}</b></div>
        </Card>

        <Card title="Configuration" subtitle="Périmètre de la plateforme">
          <div className="list-row"><span>Modules configurés</span><b className="num">{modulesActifs.length}</b></div>
          <div className="list-row"><span>Profils de droits</span><b className="num">{roles}</b></div>
          <div className="list-row" style={{ borderBottom: 0 }}>
            <span>Actions rapides</span>
            <span style={{ display: "flex", gap: 8 }}>
              <Link className="btn btn-secondary btn-sm" href="/administration/agences">Agences</Link>
              <Link className="btn btn-secondary btn-sm" href="/administration/utilisateurs">Utilisateurs</Link>
            </span>
          </div>
        </Card>
      </section>

      <section className="grid grid-main">
        <Card title="Journal d’audit — dernières actions" subtitle="Traçabilité des opérations sensibles">
          <div className="table-wrap">
            <table className="tbl">
              <thead><tr><th>Date</th><th>Action</th><th>Entité</th><th>Détail</th></tr></thead>
              <tbody>
                {recentAudit.map((a) => (
                  <tr key={a.id}>
                    <td className="cell-muted num">{a.createdAt.toISOString().slice(0, 16).replace("T", " ")}</td>
                    <td><span className="pill gray"><i />{a.action}</span></td>
                    <td className="cell-muted">{a.entity}</td>
                    <td className="cell-muted" style={{ whiteSpace: "normal", maxWidth: 380 }}>{a.detail ?? "—"}</td>
                  </tr>
                ))}
                {recentAudit.length === 0 && <tr><td colSpan={4} style={{ textAlign: "center", padding: 20, color: "var(--muted)" }}>Aucune entrée pour le moment.</td></tr>}
              </tbody>
            </table>
          </div>
        </Card>

        <Card title="Connexions récentes" subtitle="Historique des sessions">
          <div className="table-wrap">
            <table className="tbl">
              <thead><tr><th>Date</th><th>Utilisateur</th><th>Résultat</th></tr></thead>
              <tbody>
                {recentLogins.map((a) => (
                  <tr key={a.id}>
                    <td className="cell-muted num">{a.createdAt.toISOString().slice(0, 16).replace("T", " ")}</td>
                    <td className="cell-strong">{a.detail ?? "—"}</td>
                    <td><span className="pill green"><i />succès</span></td>
                  </tr>
                ))}
                {recentLogins.length === 0 && <tr><td colSpan={3} style={{ textAlign: "center", padding: 20, color: "var(--muted)" }}>Aucune connexion enregistrée.</td></tr>}
              </tbody>
            </table>
          </div>
        </Card>
      </section>

      {failedLogins > 0 && (
        <div className="alert-item" style={{ display: "flex", gap: 10, alignItems: "center", padding: "12px 16px", borderRadius: 10, background: "var(--red-soft)", color: "var(--red)", fontSize: 12.5, fontWeight: 600 }}>
          <AlertTriangle size={15} /> {failedLogins} tentative(s) de connexion refusée(s) sur les dernières 24 h — consultez le journal d’audit.
        </div>
      )}
    </div>
  );
}
