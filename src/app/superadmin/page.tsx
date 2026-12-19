import Link from "next/link";
import { connection } from "next/server";
import { redirect } from "next/navigation";
import { AlertTriangle, ArrowRight, CheckCircle2, Download, Plus } from "lucide-react";
import { getSuperAdminContext } from "@/lib/superadmin";
import { prisma } from "@/lib/prisma";
import { companyOverviews, platformActivity, platformInsights, type Bucket, type CompanyOverview } from "@/lib/superadmin-overview";
import { getAnnouncement } from "@/lib/announcement";
import { AnnouncementForm } from "./announcement-form";
import { ClassicGlyph } from "@/components/classic/icons";
import type { ClassicIcon } from "@/lib/classic-home";

export const instant = false;

const frDate = (d: string) => (d ? d.split("-").reverse().join("/") : "—");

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

/** Statut affiché d'une entreprise (un seul, par ordre de priorité). */
function statusOf(c: CompanyOverview): { key: string; label: string; pill: string } {
  if (!c.isActive) return { key: "suspendues", label: "Suspendue", pill: "gray" };
  if (c.setupPending) return { key: "configurer", label: "À configurer", pill: "amber" };
  if (c.idle) return { key: "inactives", label: "Inactive 30 j", pill: "blue" };
  return { key: "actives", label: "Active", pill: "green" };
}

export default async function SuperadminPage() {
  await connection();
  const ctx = await getSuperAdminContext();
  if (!ctx) redirect("/connexion");

  const now = new Date();
  const companies = await companyOverviews(now);
  const [activity, insights, announcement, activeUsers30d, devices, devicesSeen7d, recentLogs] = await Promise.all([
    platformActivity(now, companies),
    platformInsights(now),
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
  const totalAgencies = companies.reduce((s, c) => s + c.agencies, 0);
  const newThisMonth = activity.created.at(-1)?.value ?? 0;
  const logins30 = activity.logins.reduce((s, d) => s + d.value, 0);
  const firstName = ctx.admin.name.split(/\s+/)[0] || "";
  const today = now.toLocaleDateString("fr-FR", { timeZone: "Africa/Brazzaville", weekday: "long", day: "numeric", month: "long", year: "numeric" });

  const trend = (cur: number, prev: number) => (prev === 0 ? (cur > 0 ? "nouveau" : "stable") : `${cur >= prev ? "+" : "−"}${Math.abs(Math.round(((cur - prev) / prev) * 100))} % vs 30 j préc.`);
  const kpis: { label: string; value: number; hint: string; icon: ClassicIcon; href: string }[] = [
    { label: "Entreprises", value: companies.length, hint: `${newThisMonth} nouvelle(s) ce mois`, icon: "company", href: "/superadmin/entreprises" },
    { label: "Utilisateurs", value: totalUsers, hint: `${activeUsers30d} connecté(s) sur 30 j`, icon: "users", href: "/superadmin/entreprises" },
    { label: "Agences & sites", value: totalAgencies, hint: "toutes entreprises", icon: "admin", href: "/superadmin/entreprises" },
    { label: "Connexions (30 j)", value: logins30, hint: `${trend(logins30, insights.loginsPrev)} · ${activity.failed7d} échec(s) 7 j`, icon: "activity", href: "/superadmin/activite" },
    { label: "Postes desktop", value: devices, hint: `${devicesSeen7d} vu(s) sur 7 j · ${insights.staleDevices} muet(s)`, icon: "desktop", href: "/superadmin/postes" },
  ];

  const todo = [
    { key: "configurer", label: "En attente de première configuration", count: companies.filter((c) => c.setupPending).length },
    { key: "abonnement", label: "Abonnement expiré ou échu sous 15 jours", count: companies.filter((c) => c.subscriptionState === "soon" || c.subscriptionState === "expired").length },
    { key: "inactives", label: "Sans connexion depuis 30 jours", count: companies.filter((c) => c.idle).length },
    { key: "suspendues", label: "Entreprises suspendues", count: companies.filter((c) => !c.isActive).length },
  ].filter((t) => t.count > 0);

  const breakdown = [
    { key: "actives", label: "Actives", color: "var(--green)" },
    { key: "configurer", label: "À configurer", color: "var(--amber)" },
    { key: "inactives", label: "Inactives 30 j", color: "#1565d8" },
    { key: "suspendues", label: "Suspendues", color: "#9aa3b2" },
  ].map((b) => ({ ...b, count: companies.filter((c) => statusOf(c).key === b.key).length }));

  const usageRank = companies
    .filter((c) => c.isActive && !c.setupPending)
    .map((c) => ({ c, n: insights.usage.get(c.id) ?? 0 }))
    .sort((a, b) => b.n - a.n);
  const usageMax = Math.max(1, ...usageRank.map((u) => u.n));
  const failedRows = [...insights.failedByCompany.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4);

  const subs = companies
    .filter((c) => c.subscription?.expiresAt)
    .sort((a, b) => (a.subscription!.expiresAt < b.subscription!.expiresAt ? -1 : 1))
    .slice(0, 6);

  return (
    <div className="sa-home sd">
      <div className="page-head">
        <div>
          <span className="eyebrow">Supervision plateforme · {today}</span>
          <h1>Bonjour{firstName ? `, ${firstName}` : ""}</h1>
          <p>Comptes, abonnements et activité. Le superadmin n’accède pas aux données métier.</p>
        </div>
        <div className="sa-actions">
          <a className="btn btn-secondary" href="/superadmin/export" download><Download size={14} /> Exporter (CSV)</a>
          <Link className="btn btn-primary" href="/superadmin/entreprises/nouvelle"><Plus size={14} /> Nouvelle entreprise</Link>
        </div>
      </div>

      {todo.length > 0 ? (
        <section className="sd-alerts" aria-label="À traiter">
          <h2><AlertTriangle size={15} /> À traiter</h2>
          <ul>
            {todo.map((t) => (
              <li key={t.key}>
                <Link href={`/superadmin/entreprises?filtre=${t.key}`}>
                  <b>{t.count}</b><span>{t.label}</span><ArrowRight size={14} />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : (
        <section className="sd-alerts is-ok" aria-label="À traiter">
          <h2><CheckCircle2 size={15} /> Rien à traiter — toutes les entreprises sont en ordre.</h2>
        </section>
      )}

      <section className="sa-kpis" aria-label="Indicateurs plateforme">
        {kpis.map((k) => (
          <Link className="sa-kpi sd-kpi" key={k.label} href={k.href}>
            <ClassicGlyph icon={k.icon} size={20} />
            <span><small>{k.label}</small><b>{k.value.toLocaleString("fr-FR")}</b><em>{k.hint}</em></span>
          </Link>
        ))}
      </section>

      <div className="sd-split">
        <section className="card">
          <header className="card-head"><div><h2>Usage par entreprise</h2><p>Actions métier tracées sur 30 jours. Les entreprises silencieuses sont à contacter.</p></div></header>
          <ul className="sd-usage">
            {usageRank.slice(0, 7).map(({ c, n }) => (
              <li key={c.id}>
                <Link href={`/superadmin/entreprises/${c.id}`}>
                  <span className="sd-usage-name">{c.name}</span>
                  <span className="sd-usage-bar"><i style={{ width: `${(n / usageMax) * 100}%` }} /></span>
                  <b className={n === 0 ? "is-zero" : ""}>{n.toLocaleString("fr-FR")}</b>
                </Link>
              </li>
            ))}
            {usageRank.length === 0 && <li className="cell-muted" style={{ padding: 16 }}>Aucune entreprise en exploitation.</li>}
          </ul>
        </section>
        <section className="card">
          <header className="card-head"><div><h2>Parc d’entreprises</h2><p>Répartition par statut.</p></div></header>
          <div className="card-body">
            {companies.length === 0 ? <p className="cell-muted">Aucune entreprise.</p> : (
              <>
                <div className="sd-stack" role="img" aria-label={breakdown.map((b) => `${b.label} : ${b.count}`).join(", ")}>
                  {breakdown.filter((b) => b.count > 0).map((b) => (
                    <i key={b.key} style={{ flexGrow: b.count, background: b.color }} title={`${b.label} : ${b.count}`} />
                  ))}
                </div>
                <ul className="sd-legend">
                  {breakdown.map((b) => (
                    <li key={b.key}>
                      <Link href={`/superadmin/entreprises?filtre=${b.key}`}>
                        <i style={{ background: b.color }} />{b.label}<b>{b.count}</b>
                      </Link>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
        </section>
      </div>

      <div className="sd-pair">
        <section className="card">
          <header className="card-head"><div><h2>Connexions par jour</h2><p>30 derniers jours, toutes entreprises.</p></div></header>
          <div className="card-body"><Bars data={activity.logins} unit="connexion(s)" every={5} /></div>
        </section>
        <section className="card">
          <header className="card-head"><div><h2>Sécurité</h2><p>Échecs de connexion (7 j), accès Mode God (30 j), sessions superadmin.</p></div>
            <Link className="btn btn-secondary btn-sm" href="/superadmin/parametres">Sessions <ArrowRight size={13} /></Link>
          </header>
          <ul className="sd-list">
            <li className="sd-sec"><span>Sessions superadmin ouvertes</span><b>{insights.superSessions}</b></li>
            {failedRows.map(([id, n]) => (
              <li key={id} className="sd-sec"><span>Échecs de connexion · {companyName.get(id) ?? "—"}</span><b className={n >= 5 ? "is-warn" : ""}>{n}</b></li>
            ))}
            {failedRows.length === 0 && <li className="sd-sec"><span>Aucun échec de connexion sur 7 jours</span><b>0</b></li>}
            {insights.god.map((g, i) => (
              <li key={i} className="sd-sec">
                <span>Mode God · {companyName.get(g.companyId) ?? "—"}<small>{g.detail.replace("Mode God ouvert par ", "par ")}</small></span>
                <em>{g.at.toLocaleString("fr-FR", { timeZone: "Africa/Brazzaville", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}</em>
              </li>
            ))}
            {insights.god.length === 0 && <li className="sd-sec"><span>Aucun accès Mode God sur 30 jours</span><b>0</b></li>}
          </ul>
        </section>
      </div>

      <div className="sd-pair">
        <section className="card">
          <header className="card-head">
            <div><h2>Dernières entreprises</h2><p>{companies.length} au total, les plus récentes en premier.</p></div>
            <Link className="btn btn-secondary btn-sm" href="/superadmin/entreprises">Voir toutes <ArrowRight size={13} /></Link>
          </header>
          <ul className="sd-list">
            {companies.slice(0, 5).map((c) => {
              const st = statusOf(c);
              return (
                <li key={c.id}>
                  <Link href={`/superadmin/entreprises/${c.id}`}>
                    <span>
                      <b>{c.name}</b>
                      <small>{c.adminName || "—"} · {c.agencies} agence(s) · {c.users} utilisateur(s) · créée le {frDate(c.createdAt)}</small>
                    </span>
                    <span className={`pill ${st.pill}`}><i />{st.label}</span>
                  </Link>
                </li>
              );
            })}
            {companies.length === 0 && <li className="cell-muted" style={{ padding: 16 }}>Aucune entreprise.</li>}
          </ul>
        </section>

        <section className="card">
          <header className="card-head"><div><h2>Abonnements à suivre</h2><p>Classés par échéance.</p></div></header>
          <ul className="sd-list">
            {subs.map((c) => (
              <li key={c.id}>
                <Link href={`/superadmin/entreprises/${c.id}`}>
                  <span>
                    <b>{c.name}</b>
                    <small>{c.subscription?.plan || "Suivi"} · échéance {frDate(c.subscription!.expiresAt)}</small>
                  </span>
                  <span className={`pill ${c.subscriptionState === "ok" ? "green" : "amber"}`}>
                    <i />{c.subscriptionState === "expired" ? "Expiré" : c.subscriptionState === "soon" ? "Bientôt échu" : "À jour"}
                  </span>
                </Link>
              </li>
            ))}
            {subs.length === 0 && <li className="cell-muted" style={{ padding: 16 }}>Aucun abonnement renseigné. Ajoutez une échéance depuis la fiche d’une entreprise.</li>}
          </ul>
        </section>
      </div>

      <div className="sd-pair">
        <section className="card">
          <header className="card-head"><div><h2>Comptes ouverts par mois</h2><p>12 derniers mois.</p></div></header>
          <div className="card-body"><Bars data={activity.created} unit="entreprise(s)" every={2} /></div>
        </section>
        <AnnouncementForm text={announcement?.text ?? ""} level={announcement?.level ?? "info"} />
      </div>

      <section className="card">
        <header className="card-head">
          <div><h2>Activité récente</h2><p>Dernières actions tracées toutes entreprises confondues.</p></div>
          <Link className="btn btn-secondary btn-sm" href="/superadmin/activite">Tout voir <ArrowRight size={13} /></Link>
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
