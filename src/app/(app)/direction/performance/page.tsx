import Link from "next/link";
import { connection } from "next/server";
import { redirect } from "next/navigation";
import { Award, Medal, Trophy } from "lucide-react";
import { getSessionContext, scopeAgencyIds } from "@/lib/session";
import { canViewPerformance, isAgencyDirector } from "@/lib/direction";
import { teamPerformance, PERF_CATEGORIES, type PerfCategory } from "@/lib/team-performance";
import { prisma } from "@/lib/prisma";
import { fcfa } from "@/lib/format";
import { UserAvatar } from "@/components/user-avatar";
import { DirectionTabs } from "../direction-tabs";

export const instant = false;

const PERIODS = [["month", "Mois"], ["quarter", "Trimestre"], ["year", "Année"], ["all", "Tout"]] as const;

function lastSeen(iso: string | null) {
  if (!iso) return "Jamais connecté";
  const d = new Date(iso);
  return `Vu le ${d.toLocaleDateString("fr-FR")} à ${d.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}`;
}

export default async function TeamPerformancePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await connection();
  const ctx = await getSessionContext();
  if (!ctx) redirect("/connexion");
  if (!canViewPerformance(ctx)) redirect("/espace");

  const params = await searchParams;
  const str = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? null;
  const periode = str(params.periode) ?? "month";
  const agence = str(params.agence);
  const profil = (PERF_CATEGORIES.some((c) => c.key === str(params.profil)) ? str(params.profil) : null) as PerfCategory | null;
  const agencyIds = scopeAgencyIds(ctx);

  const [perf, agencies] = await Promise.all([
    teamPerformance(ctx.companyId!, agencyIds, periode, agence),
    prisma.agency.findMany({ where: { id: { in: agencyIds } }, select: { id: true, code: true, name: true }, orderBy: { code: "asc" } }),
  ]);
  const { totals, period, activeSellers, byCategory } = perf;
  const members = profil ? perf.members.filter((m) => m.category === profil) : perf.members;
  const top = Math.max(1, ...members.map((m) => m.revenue));
  const podium = members.filter((m) => m.revenue > 0).slice(0, 3);
  const href = (p: string, a: string | null, f: string | null = profil) =>
    `/direction/performance?periode=${p}${a ? `&agence=${a}` : ""}${f ? `&profil=${f}` : ""}`;
  const medals = [Trophy, Medal, Award];

  return (
    <div className="page-stack">
      <header className="page-head">
        <div>
          <span className="eyebrow">Direction générale · {period.label}</span>
          <h1>Performance des équipes</h1>
          <p>Résultats de chaque collaborateur selon son métier : ventes et encaissements, caisse et écarts, stock, comptabilité et activité.</p>
        </div>
      </header>
      <DirectionTabs showTeam={isAgencyDirector(ctx)} />

      <div className="perf-filters">
        <div className="seg">
          {PERIODS.map(([k, l]) => <Link key={k} href={href(k, agence)} className={periode === k ? "is-on" : ""}>{l}</Link>)}
        </div>
        {agencies.length > 1 && (
          <div className="seg">
            <Link href={href(periode, null)} className={!agence ? "is-on" : ""}>Toutes agences</Link>
            {agencies.map((a) => <Link key={a.id} href={href(periode, a.id)} className={agence === a.id ? "is-on" : ""}>{a.code}</Link>)}
          </div>
        )}
        {byCategory.length > 1 && (
          <div className="seg">
            <Link href={href(periode, agence, null)} className={!profil ? "is-on" : ""}>Tous les profils</Link>
            {byCategory.map((c) => <Link key={c.key} href={href(periode, agence, c.key)} className={profil === c.key ? "is-on" : ""}>{c.label}</Link>)}
          </div>
        )}
      </div>

      <section className="erp-home-stats">
        {[
          { label: "CA HT de l'équipe", value: fcfa(totals.revenue, true), hint: `${totals.invoices} facture(s)` },
          { label: "Encaissements", value: fcfa(totals.collected, true), hint: "règlements clients saisis" },
          { label: "Vendeurs actifs", value: `${activeSellers} / ${members.length}`, hint: "ont facturé sur la période" },
          { label: "Opérations tracées", value: totals.actions.toLocaleString("fr-FR"), hint: "journal d'audit" },
        ].map((k) => (
          <article className="erp-stat" key={k.label}>
            <span className="erp-stat-copy"><small>{k.label}</small><b>{k.value}</b><em>{k.hint}</em></span>
          </article>
        ))}
      </section>

      {byCategory.length > 0 && !profil && (
        <section className="card">
          <header className="card-head"><div><h2>Synthèse par profil</h2><p>Résultats cumulés de chaque famille de métiers sur la période.</p></div></header>
          <div className="table-wrap">
            <table className="tbl">
              <thead><tr><th>Profil</th><th className="num">Collaborateurs</th><th className="num">CA HT</th><th className="num">Encaissé</th><th className="num">Écarts de caisse</th><th className="num">Opérations</th></tr></thead>
              <tbody>
                {byCategory.map((c) => (
                  <tr key={c.key}>
                    <td className="cell-strong"><Link href={href(periode, agence, c.key)}>{c.label}</Link></td>
                    <td className="num">{c.count}</td>
                    <td className="num">{fcfa(c.revenue, true)}</td>
                    <td className="num">{fcfa(c.collected, true)}</td>
                    <td className="num" style={{ color: c.cashVariance > 0 ? "var(--red)" : undefined }}>{c.key === "caisse" || c.cashVariance > 0 ? fcfa(c.cashVariance, true) : "—"}</td>
                    <td className="num">{c.actions}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {podium.length > 0 && (
        <section className="perf-podium" aria-label="Meilleurs vendeurs">
          {podium.map((m, i) => {
            const Icon = medals[i];
            return (
              <article key={m.id} className={`perf-podium-card rank-${i + 1}`}>
                <span className="perf-medal"><Icon size={16} /></span>
                <UserAvatar name={m.name} src={m.avatar} size={72} />
                <b>{m.name}</b>
                <small>{m.role} · {m.agency}</small>
                <strong>{fcfa(m.revenue, true)}</strong>
              </article>
            );
          })}
        </section>
      )}

      <section className="perf-grid">
        {members.map((m) => (
          <article key={m.id} className={`perf-card ${m.active ? "" : "is-off"}`}>
            <header>
              <UserAvatar name={m.name} src={m.avatar} size={52} />
              <div>
                <b>{m.name}</b>
                <small>{m.role}</small>
                <small>{m.agency} · {lastSeen(m.lastLoginAt)}</small>
              </div>
              <span className="perf-rank">#{m.rank}</span>
            </header>
            <div className="perf-bar" title={`${Math.round((m.revenue / top) * 100)} % du meilleur résultat`}>
              <i style={{ width: `${Math.max(0, Math.min(100, (m.revenue / top) * 100))}%` }} />
            </div>
            <dl>
              <div><dt>CA HT</dt><dd>{fcfa(m.revenue, true)}</dd></div>
              <div><dt>Factures</dt><dd>{m.invoices}</dd></div>
              <div><dt>Panier moyen</dt><dd>{fcfa(m.avgBasket, true)}</dd></div>
              <div><dt>Encaissé</dt><dd>{fcfa(m.collected, true)}</dd></div>
              <div><dt>Devis transformés</dt><dd>{m.quotes ? `${m.quotesConverted}/${m.quotes} (${m.conversionRate} %)` : "—"}</dd></div>
              <div><dt>Opérations</dt><dd>{m.actions}</dd></div>
              {m.cashSessions > 0 && <>
                <div><dt>Sessions de caisse</dt><dd>{m.cashSessions}</dd></div>
                <div><dt>Écart de caisse</dt><dd style={{ color: m.cashVariance > 0 ? "var(--red)" : undefined }}>{m.cashVariance > 0 ? `${fcfa(m.cashVariance, true)} (${m.cashVarianceSessions} sess.)` : "Aucun"}</dd></div>
              </>}
              {(m.cashIn > 0 || m.cashOut > 0) && <>
                <div><dt>Entrées caisse</dt><dd>{fcfa(m.cashIn, true)}</dd></div>
                <div><dt>Sorties caisse</dt><dd>{fcfa(m.cashOut, true)}</dd></div>
              </>}
              {m.stockMoves > 0 && <>
                <div><dt>Mouvements de stock</dt><dd>{m.stockMoves}</dd></div>
                <div><dt>Ajustements / inventaires</dt><dd>{m.stockAdjustments}</dd></div>
              </>}
              {m.journalEntries > 0 && <div><dt>Écritures comptables</dt><dd>{m.journalEntries}</dd></div>}
            </dl>
            {!m.active && <span className="pill gray"><i />Compte désactivé</span>}
          </article>
        ))}
        {members.length === 0 && <p className="cl-empty">Aucun collaborateur dans ce périmètre.</p>}
      </section>
    </div>
  );
}
