import Link from "next/link";
import { connection } from "next/server";
import { redirect } from "next/navigation";
import { getSuperAdminContext } from "@/lib/superadmin";
import { prisma } from "@/lib/prisma";
import { SuperadminCompanies } from "./companies-client";
import { PendingRequests } from "./pending-requests";

export const instant = false;

function fmtDateTime(d: Date) {
  return d.toISOString().slice(0, 16).replace("T", " ");
}

export default async function SuperadminPage() {
  await connection();
  const ctx = await getSuperAdminContext();
  if (!ctx) redirect("/connexion");

  const companies = await prisma.company.findMany({
    orderBy: { createdAt: "desc" },
    include: {
      agencies: { select: { id: true, isActive: true } },
      _count: { select: { users: true } },
    },
  });

  const rows = companies.map((c) => ({
    id: c.id,
    name: c.name,
    legalForm: c.legalForm ?? "",
    taxId: c.taxId ?? "",
    email: c.email ?? "",
    phone: c.phone ?? "",
    isActive: c.isActive,
    onboardingStatus: c.onboardingStatus,
    createdAt: c.createdAt.toISOString().slice(0, 10),
    agencies: c.agencies.length,
    agenciesActive: c.agencies.filter((a) => a.isActive).length,
    users: c._count.users,
  }));

  const pendingRequests = rows
    .filter((r) => r.onboardingStatus === "PENDING")
    .map((r) => ({ id: r.id, name: r.name, legalForm: r.legalForm, email: r.email, createdAt: r.createdAt }));

  const totalAgencies = rows.reduce((s, r) => s + r.agencies, 0);
  const totalUsers = rows.reduce((s, r) => s + r.users, 0);
  const activeCompanies = rows.filter((r) => r.isActive).length;
  const since30d = new Date(new Date().getTime() - 30 * 24 * 3600 * 1000);

  const [activeUsers30d, recentLogs] = await Promise.all([
    prisma.user.count({ where: { lastLoginAt: { gte: since30d } } }),
    prisma.auditLog.findMany({ orderBy: { createdAt: "desc" }, take: 8 }),
  ]);
  const logCompanyIds = [...new Set(recentLogs.map((l) => l.companyId))];
  const logUserIds = [...new Set(recentLogs.map((l) => l.userId).filter((x): x is string => Boolean(x)))];
  const [logCompanies, logUsers] = await Promise.all([
    prisma.company.findMany({ where: { id: { in: logCompanyIds } }, select: { id: true, name: true } }),
    prisma.user.findMany({ where: { id: { in: logUserIds } }, select: { id: true, name: true } }),
  ]);
  const logCompanyName = new Map(logCompanies.map((c) => [c.id, c.name]));
  const logUserName = new Map(logUsers.map((u) => [u.id, u.name]));

  const recentCompanies = [...companies]
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    .slice(0, 5);

  const kpis = [
    { label: "Entreprises", value: rows.length, hint: `${activeCompanies} active(s)` },
    { label: "Agences & sites", value: totalAgencies, hint: "tous tenants" },
    { label: "Utilisateurs", value: totalUsers, hint: "comptes métier" },
    { label: "Actifs (30 j)", value: activeUsers30d, hint: "dernière connexion" },
    { label: "Entreprises inactives", value: rows.length - activeCompanies, hint: "accès suspendu" },
  ];

  return (
    <div className="page-stack" style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <div className="page-head">
        <div>
          <span className="eyebrow">Supervision plateforme</span>
          <h1>Entreprises &amp; agences</h1>
          <p>Vue consolidée des tenants enregistrés. Le superadmin supervise et active les espaces sans accéder aux données métier.</p>
        </div>
        <div className="head-actions">
          <Link className="btn btn-secondary" href="/connexion">Retour connexion</Link>
        </div>
      </div>

      <section className="grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))" }}>
        {kpis.map((k) => (
          <div className="card" key={k.label} style={{ padding: "16px 18px" }}>
            <div style={{ fontSize: 11.5, color: "var(--muted)", fontWeight: 600 }}>{k.label}</div>
            <div className="num" style={{ fontSize: 24, fontWeight: 800, color: "var(--ink)", marginTop: 6, letterSpacing: "-0.02em" }}>{k.value}</div>
            <div style={{ fontSize: 10.5, color: "var(--faint)", marginTop: 3 }}>{k.hint}</div>
          </div>
        ))}
      </section>

      <PendingRequests companies={pendingRequests} />

      <section className="grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))", gap: 20 }}>
        <div className="card">
          <header className="card-head">
            <div>
              <h2>Dernières inscriptions</h2>
              <p>Entreprises enregistrées le plus récemment.</p>
            </div>
            <Link className="btn btn-secondary btn-sm" href="/superadmin/activite">Voir l’activité</Link>
          </header>
          <div className="table-wrap">
            <table className="tbl">
              <tbody>
                {recentCompanies.map((c) => (
                  <tr key={c.id}>
                    <td>
                      <Link href={`/superadmin/entreprises/${c.id}`} className="cell-strong" style={{ color: "var(--accent-strong)" }}>{c.name}</Link>
                      <div className="cell-muted">{c.createdAt.toISOString().slice(0, 10)}</div>
                    </td>
                    <td className="num cell-muted">{c.agencies.length} agence(s)</td>
                    <td className="num cell-muted">{c._count.users} user(s)</td>
                    <td><span className={`pill ${c.isActive ? "green" : "gray"}`}><i />{c.isActive ? "Active" : "Inactive"}</span></td>
                  </tr>
                ))}
                {recentCompanies.length === 0 && (
                  <tr><td style={{ textAlign: "center", padding: 20, color: "var(--muted)" }}>Aucune entreprise.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        <div className="card">
          <header className="card-head">
            <div>
              <h2>Activité récente</h2>
              <p>Dernières actions tracées toutes entreprises confondues.</p>
            </div>
            <Link className="btn btn-secondary btn-sm" href="/superadmin/activite">Tout voir</Link>
          </header>
          <div className="table-wrap">
            <table className="tbl">
              <tbody>
                {recentLogs.map((l) => (
                  <tr key={l.id}>
                    <td className="cell-muted num" style={{ whiteSpace: "nowrap" }}>{fmtDateTime(l.createdAt)}</td>
                    <td>
                      <span className="cell-strong">{logCompanyName.get(l.companyId) ?? "—"}</span>
                      <div className="cell-muted">
                        {l.action} · {l.entity} · {l.userId ? logUserName.get(l.userId) ?? "—" : "système"}
                      </div>
                    </td>
                  </tr>
                ))}
                {recentLogs.length === 0 && (
                  <tr><td style={{ textAlign: "center", padding: 20, color: "var(--muted)" }}>Aucune activité.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      <SuperadminCompanies companies={rows} />
    </div>
  );
}
