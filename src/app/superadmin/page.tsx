import Link from "next/link";
import { connection } from "next/server";
import { redirect } from "next/navigation";
import { Download, UserPlus } from "lucide-react";
import { getSuperAdminContext } from "@/lib/superadmin";
import { prisma } from "@/lib/prisma";
import { companyOverviews, platformActivity, type Bucket } from "@/lib/superadmin-overview";
import { getAnnouncement } from "@/lib/announcement";
import { SuperadminCompanies, type CompanyFilter } from "./companies-client";
import { AnnouncementForm } from "./announcement-form";
import { ClassicGlyph } from "@/components/classic/icons";
import type { ClassicIcon } from "@/lib/classic-home";

export const instant = false;

const FILTER_KEYS: CompanyFilter[] = ["toutes", "actives", "configurer", "inactives", "abonnement", "suspendues"];

/** Histogramme d'effectifs (une seule série, valeur au survol). */
function Bars({ data, unit, every }: { data: Bucket[]; unit: string; every: number }) {
  const max = Math.max(1, ...data.map((d) => d.value));
  return (
    <div className="sa-chart">
      <span className="sa-chart-max">max. {max}</span>
      <ul>
        {data.map((d, i) => (
          <li key={d.title} title={`${d.title} : ${d.value} ${unit}`} aria-label={`${d.title} : ${d.value} ${unit}`}>
            <span className="sa-bar"><i style={{ height: `${(d.value / max) * 100}%` }} /></span>
            <small aria-hidden>{(data.length - 1 - i) % every === 0 ? d.label : ""}</small>
          </li>
        ))}
      </ul>
    </div>
  );
}

export default async function SuperadminPage({ searchParams }: { searchParams: Promise<{ filtre?: string }> }) {
  await connection();
  const ctx = await getSuperAdminContext();
  if (!ctx) redirect("/connexion");

  const { filtre } = await searchParams;
  const filter = FILTER_KEYS.find((k) => k === filtre) ?? "toutes";
  const now = new Date();
  const companies = await companyOverviews(now);
  const [activity, announcement, activeUsers30d, devices, devicesSeen7d, recentLogs] = await Promise.all([
    platformActivity(now, companies),
    getAnnouncement(),
    prisma.user.count({ where: { lastLoginAt: { gte: new Date(now.getTime() - 30 * 86_400_000) } } }),
    prisma.device.count({ where: { revokedAt: null } }),
    prisma.device.count({ where: { revokedAt: null, lastSeenAt: { gte: new Date(now.getTime() - 7 * 86_400_000) } } }),
    prisma.auditLog.findMany({ orderBy: { createdAt: "desc" }, take: 8 }),
  ]);
  const logUsers = await prisma.user.findMany({
    where: { id: { in: recentLogs.map((l) => l.userId).filter((x): x is string => Boolean(x)) } },
    select: { id: true, name: true },
  });
  const userName = new Map(logUsers.map((u) => [u.id, u.name]));
  const companyName = new Map(companies.map((c) => [c.id, c.name]));

  const totalUsers = companies.reduce((s, c) => s + c.users, 0);
  const newThisMonth = activity.created.at(-1)?.value ?? 0;
  const logins30 = activity.logins.reduce((s, d) => s + d.value, 0);

  const kpis: { label: string; value: number; hint: string; icon: ClassicIcon }[] = [
    { label: "Entreprises", value: companies.length, hint: `${companies.filter((c) => c.isActive).length} active(s) · ${newThisMonth} ce mois`, icon: "company" },
    { label: "Utilisateurs", value: totalUsers, hint: `${activeUsers30d} connecté(s) sur 30 j`, icon: "users" },
    { label: "Agences & sites", value: companies.reduce((s, c) => s + c.agencies, 0), hint: "toutes entreprises", icon: "admin" },
    { label: "Connexions (30 j)", value: logins30, hint: `${activity.failed7d} échec(s) sur 7 j`, icon: "activity" },
    { label: "Postes desktop", value: devices, hint: `${devicesSeen7d} vu(s) sur 7 j`, icon: "desktop" },
  ];

  const todo: { key: CompanyFilter; label: string; count: number }[] = [
    { key: "configurer" as const, label: "Comptes en attente de première configuration", count: companies.filter((c) => c.setupPending).length },
    { key: "abonnement" as const, label: "Abonnements expirés ou échus sous 15 jours", count: companies.filter((c) => c.subscriptionState === "soon" || c.subscriptionState === "expired").length },
    { key: "inactives" as const, label: "Entreprises sans connexion depuis 30 jours", count: companies.filter((c) => c.idle).length },
    { key: "suspendues" as const, label: "Entreprises suspendues", count: companies.filter((c) => !c.isActive).length },
  ].filter((t) => t.count > 0);

  return (
    <div className="sa-home">
      <div className="page-head">
        <div>
          <span className="eyebrow">Supervision plateforme</span>
          <h1>Tableau de bord superadmin</h1>
          <p>Comptes, abonnements et activité. Le superadmin n’accède pas aux données métier.</p>
        </div>
        <div className="sa-actions">
          <a className="btn btn-secondary" href="/superadmin/export" download><Download size={14} /> Exporter (CSV)</a>
          <Link className="btn btn-primary" href="/superadmin/entreprises/nouvelle"><UserPlus size={14} /> Nouveau compte</Link>
        </div>
      </div>

      <section className="sa-kpis" aria-label="Indicateurs plateforme">
        {kpis.map((k) => (
          <article className="sa-kpi" key={k.label}>
            <ClassicGlyph icon={k.icon} size={20} />
            <span><small>{k.label}</small><b>{k.value.toLocaleString("fr-FR")}</b><em>{k.hint}</em></span>
          </article>
        ))}
      </section>

      <div className="sa-grid">
        <section className="card">
          <header className="card-head"><div><h2>Connexions par jour</h2><p>30 derniers jours, toutes entreprises.</p></div></header>
          <div className="card-body"><Bars data={activity.logins} unit="connexion(s)" every={7} /></div>
        </section>
        <section className="card">
          <header className="card-head"><div><h2>Comptes ouverts par mois</h2><p>12 derniers mois.</p></div></header>
          <div className="card-body"><Bars data={activity.created} unit="entreprise(s)" every={2} /></div>
        </section>
      </div>

      <div className="sa-grid">
        <section className="card">
          <header className="card-head"><div><h2>À traiter</h2><p>Cliquez pour filtrer la liste.</p></div></header>
          <ul className="sa-todo">
            {todo.map((t) => (
              <li key={t.key}><Link href={`/superadmin?filtre=${t.key}#entreprises`}><b>{t.count}</b><span>{t.label}</span></Link></li>
            ))}
            {todo.length === 0 && <li className="cell-muted">Rien à signaler.</li>}
          </ul>
        </section>
        <AnnouncementForm text={announcement?.text ?? ""} level={announcement?.level ?? "info"} />
      </div>

      <div id="entreprises">
        <SuperadminCompanies key={filter} companies={companies} initialFilter={filter} />
      </div>

      <section className="card">
        <header className="card-head">
          <div><h2>Activité récente</h2><p>Dernières actions tracées toutes entreprises confondues.</p></div>
          <Link className="btn btn-secondary btn-sm" href="/superadmin/activite">Tout voir</Link>
        </header>
        <div className="table-wrap">
          <table className="tbl">
            <tbody>
              {recentLogs.map((l) => (
                <tr key={l.id}>
                  <td className="cell-muted num" style={{ whiteSpace: "nowrap" }}>
                    {l.createdAt.toLocaleString("fr-FR", { timeZone: "Africa/Brazzaville", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}
                  </td>
                  <td>
                    <span className="cell-strong">{companyName.get(l.companyId) ?? "—"}</span>
                    <div className="cell-muted">{l.detail || `${l.action} · ${l.entity}`} · {l.userId ? userName.get(l.userId) ?? "—" : "système"}</div>
                  </td>
                </tr>
              ))}
              {recentLogs.length === 0 && <tr><td style={{ textAlign: "center", padding: 20, color: "var(--muted)" }}>Aucune activité.</td></tr>}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
