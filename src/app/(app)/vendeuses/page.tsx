import Form from "next/form";
import Link from "next/link";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { UserRoundCheck } from "lucide-react";
import { getSessionContext, scopeAgencyIds } from "@/lib/session";
import { canViewPerformance } from "@/lib/direction";
import { prisma } from "@/lib/prisma";
import { amount, dateFr } from "@/lib/format";
import { Window, Stat, StatRow } from "@/components/window";
import { PrintButton } from "@/components/print-button";
import { dayTargets, listSalesReps, loadSaleLines, summarizeReps } from "@/lib/sales-reps";
import { productTargetResults } from "@/lib/sales-targets";
import { RepForm } from "./rep-form";
import { ProductTargets } from "./product-targets";
import { EditRow } from "@/components/record-editor";

export const instant = false;

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

function gapCell(v: number) {
  return <td className="num" style={{ color: v < 0 ? "var(--red)" : v > 0 ? "var(--green)" : undefined, fontWeight: 650 }}>{v > 0 ? "+" : ""}{amount(v)}</td>;
}

/**
 * Module Vendeuses (direction) : fiches, objectifs journaliers, ventes HT
 * attribuées (ventes au client comptoir), écart à l'objectif
 * et détail des ventes « référence, libellé, quantité, PU, montant, PA, marge ».
 */
export default async function VendeusesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await connection();
  const ctx = await getSessionContext();
  if (!ctx?.companyId) redirect("/connexion");
  if (!canViewPerformance(ctx)) redirect("/espace");
  const sp = await searchParams;

  const today = new Date().toISOString().slice(0, 10);
  const monthStart = `${today.slice(0, 8)}01`;
  const du = ISO.test(one(sp.du)) ? one(sp.du) : monthStart;
  const au = ISO.test(one(sp.au)) && one(sp.au) >= du ? one(sp.au) : today;
  const scope = scopeAgencyIds(ctx);
  const agencyParam = one(sp.agence);
  const agencyIds = agencyParam && scope.includes(agencyParam) ? [agencyParam] : scope;
  const selectedId = one(sp.id);
  const vue = one(sp.vue) === "articles" ? "articles" : "lignes";

  const end = new Date(`${au}T00:00:00Z`);
  end.setUTCDate(end.getUTCDate() + 1);
  const [agencies, allReps, lines] = await Promise.all([
    prisma.agency.findMany({ where: { id: { in: scope } }, select: { id: true, code: true, name: true }, orderBy: { code: "asc" } }),
    listSalesReps(ctx.companyId),
    loadSaleLines(ctx.companyId, agencyIds, { gte: new Date(`${du}T00:00:00Z`), lt: end }),
  ]);
  const reps = allReps.filter((r) => !r.agencyId || agencyIds.includes(r.agencyId) || lines.some((l) => l.repId === r.id));
  const targets = await dayTargets(reps.map((r) => r.id), du, au);
  const summaries = summarizeReps(reps, lines, targets, du, au, today);
  const [productResults, items] = await Promise.all([
    productTargetResults(ctx.companyId, agencyIds, du, au, today, { repId: selectedId || null }),
    prisma.item.findMany({ where: { companyId: ctx.companyId, isActive: true }, select: { id: true, sku: true, name: true }, orderBy: { name: "asc" }, take: 3000 }),
  ]);
  const agencyName = new Map(agencies.map((a) => [a.id, `${a.code} — ${a.name}`]));
  const selected = summaries.find((s) => s.rep.id === selectedId) ?? null;
  const selLines = selected ? lines.filter((l) => l.repId === selected.rep.id) : [];
  const unassigned = lines.filter((l) => !l.repId).reduce((s, l) => s + l.amount, 0);

  const totals = summaries.reduce((t, s) => ({ ca: t.ca + s.ca, target: t.target + s.target, margin: t.margin + s.margin, todayCa: t.todayCa + s.today.ca, todayTarget: t.todayTarget + (s.rep.isActive ? s.today.target : 0) }), { ca: 0, target: 0, margin: 0, todayCa: 0, todayTarget: 0 });

  const qs = (extra: Record<string, string>) => {
    const p = new URLSearchParams({ du, au, ...(agencyParam ? { agence: agencyParam } : {}), ...extra });
    return `/vendeuses?${p.toString()}`;
  };

  // Regroupement par article pour la vendeuse sélectionnée.
  const byItem = new Map<string, { sku: string; label: string; qty: number; amount: number; cost: number; margin: number }>();
  for (const l of selLines) {
    const k = l.itemId ?? `txt:${l.label}`;
    const e = byItem.get(k) ?? { sku: l.sku, label: l.label, qty: 0, amount: 0, cost: 0, margin: 0 };
    e.qty += l.quantity; e.amount += l.amount; e.cost += l.cost; e.margin += l.margin;
    byItem.set(k, e);
  }

  return (
    <Window
      domain="ventes" eyebrow="Direction" title="Vendeuses (commerciales)" icon={UserRoundCheck}
      subtitle="La vendeuse (commerciale) amène le client comptoir : chaque vente comptoir lui est attribuée. Fixez les objectifs journaliers et suivez ventes, écarts et marges. Les clients enregistrés de l'agence ne sont pas liés aux vendeuses."
      actions={<PrintButton />}
    >
      {/* Dix colonnes : la page s'imprime en paysage. */}
      <style>{"@media print { @page { size: A4 landscape; margin: 8mm; } }"}</style>
      <Form className="card rep-filters no-print" action="/vendeuses">
        <label className="field"><span>Du</span><input type="date" name="du" defaultValue={du} /></label>
        <label className="field"><span>Au</span><input type="date" name="au" defaultValue={au} /></label>
        {agencies.length > 1 && (
          <label className="field"><span>Agence / boutique</span>
            <select name="agence" defaultValue={agencyParam}>
              <option value="">Toutes</option>
              {agencies.map((a) => <option key={a.id} value={a.id}>{a.code} — {a.name}</option>)}
            </select>
          </label>
        )}
        {selectedId && <input type="hidden" name="id" value={selectedId} />}
        <button className="btn btn-primary" type="submit">Afficher</button>
      </Form>

      <StatRow>
        <Stat label="Ventes du jour (HT)" value={amount(totals.todayCa)} hint={`Objectif du jour : ${amount(totals.todayTarget)}`} tone={totals.todayCa >= totals.todayTarget ? "green" : "amber"} />
        <Stat label="Ventes de la période (HT)" value={amount(totals.ca)} hint={`${dateFr(du)} → ${dateFr(au)}`} tone="accent" />
        <Stat label="Écart à l'objectif" value={`${totals.ca - totals.target > 0 ? "+" : ""}${amount(totals.ca - totals.target)}`} hint={`Objectif cumulé : ${amount(totals.target)}`} tone={totals.ca >= totals.target ? "green" : "red"} />
        <Stat label="Marge brute" value={amount(totals.margin)} hint={unassigned ? `Ventes sans vendeuse : ${amount(unassigned)}` : "Toutes les ventes sont attribuées"} />
      </StatRow>

      <div className="win-split wide-form rep-split">
        <section className="card">
          <header className="card-head">
            <div><h2>Objectifs et réalisations</h2><p>Cliquez sur une vendeuse pour voir le détail de ses ventes.</p></div>
          </header>
          <div className="table-wrap">
            <table className="tbl tbl-compact">
              <thead>
                <tr>
                  <th>Vendeuse</th><th>Agence</th><th className="num">Objectif / jour</th><th className="num">Ventes du jour</th><th className="num">Écart jour</th>
                  <th className="num">Ventes période</th><th className="num">Objectif période</th><th className="num">Écart</th><th className="num">Atteinte</th><th className="num">Marge</th>
                </tr>
              </thead>
              <tbody>
                {summaries.map((s) => (
                  <EditRow key={s.rep.id} kind="salesRep" id={s.rep.id} className={selected?.rep.id === s.rep.id ? "is-selected" : undefined} style={{ opacity: s.rep.isActive ? 1 : 0.55 }}>
                    <td><Link className="cell-strong" href={qs({ id: s.rep.id })}>{s.rep.name}</Link>{!s.rep.isActive && <div className="cell-muted">inactive</div>}</td>
                    <td className="cell-muted">{s.rep.agencyId ? agencyName.get(s.rep.agencyId) ?? "—" : "Toutes"}</td>
                    <td className="num">{amount(s.rep.dailyTarget)}</td>
                    <td className="num">{amount(s.today.ca)}</td>
                    {gapCell(s.today.gap)}
                    <td className="num">{amount(s.ca)}</td>
                    <td className="num">{amount(s.target)}</td>
                    {gapCell(s.gap)}
                    <td className="num">{s.pct == null ? "—" : `${s.pct.toLocaleString("fr-FR")} %`}</td>
                    <td className="num">{amount(s.margin)}</td>
                  </EditRow>
                ))}
                {summaries.length === 0 && (
                  <tr><td colSpan={10} className="empty-cell">Aucune vendeuse. Ajoutez-en une avec le formulaire.</td></tr>
                )}
              </tbody>
              {summaries.length > 0 && (
                <tfoot>
                  <tr>
                    <th colSpan={3}>Total</th><th className="num">{amount(totals.todayCa)}</th><th className="num">{amount(totals.todayCa - totals.todayTarget)}</th>
                    <th className="num">{amount(totals.ca)}</th><th className="num">{amount(totals.target)}</th><th className="num">{amount(totals.ca - totals.target)}</th><th /><th className="num">{amount(totals.margin)}</th>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </section>

        <RepForm
          key={selected?.rep.id ?? "new"}
          agencies={agencies.map((a) => ({ id: a.id, label: `${a.code} — ${a.name}` }))}
          rep={selected ? { ...selected.rep } : null}
          today={today}
          newHref={qs({})}
        />
      </div>

      <ProductTargets
        results={productResults}
        reps={summaries.filter((s) => s.rep.isActive).map((s) => ({ id: s.rep.id, name: s.rep.name }))}
        items={items.map((i) => ({ id: i.id, label: `${i.sku} — ${i.name}` }))}
        from={`${today.slice(0, 8)}01`}
        to={new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)), 0)).toISOString().slice(0, 10)}
      />

      {selected && (
        <>
          <section className="card">
            <header className="card-head">
              <div>
                <h2>Ventes de {selected.rep.name}</h2>
                <p>{dateFr(du)} → {dateFr(au)} · {selected.tickets} vente(s) · montants HT nets des avoirs</p>
              </div>
              <div className="seg no-print">
                <Link className={vue === "lignes" ? "is-on" : ""} href={qs({ id: selected.rep.id })}>Détail</Link>
                <Link className={vue === "articles" ? "is-on" : ""} href={qs({ id: selected.rep.id, vue: "articles" })}>Par article</Link>
              </div>
            </header>
            <div className="table-wrap">
              {vue === "lignes" ? (
                <table className="tbl tbl-compact">
                  <thead>
                    <tr><th>Date</th><th>Pièce</th><th>Client</th><th>Référence</th><th>Libellé</th><th className="num">Quantité</th><th className="num">PU</th><th className="num">Montant</th><th className="num">PA</th><th className="num">Marge</th></tr>
                  </thead>
                  <tbody>
                    {selLines.map((l, i) => (
                      <tr key={`${l.documentId}-${i}`}>
                        <td className="num">{dateFr(l.date)}</td>
                        <td><Link href={`/documents/${l.documentId}`}>{l.reference}</Link></td>
                        <td className="cell-muted">{l.buyerName ?? l.customerName}</td>
                        <td>{l.sku}</td>
                        <td className="cell-wrap">{l.label}</td>
                        <td className="num">{l.quantity.toLocaleString("fr-FR")}</td>
                        <td className="num">{amount(l.unitPrice)}</td>
                        <td className="num">{amount(l.amount)}</td>
                        <td className="num">{amount(l.purchasePrice)}</td>
                        <td className="num" style={{ color: l.margin < 0 ? "var(--red)" : undefined }}>{amount(l.margin)}</td>
                      </tr>
                    ))}
                    {selLines.length === 0 && <tr><td colSpan={10} className="empty-cell">Aucune vente sur la période.</td></tr>}
                  </tbody>
                  {selLines.length > 0 && (
                    <tfoot>
                      <tr><th colSpan={5}>Total</th><th className="num">{selected.qty.toLocaleString("fr-FR")}</th><th /><th className="num">{amount(selected.ca)}</th><th /><th className="num">{amount(selected.margin)}</th></tr>
                    </tfoot>
                  )}
                </table>
              ) : (
                <table className="tbl tbl-compact">
                  <thead>
                    <tr><th>Référence</th><th>Libellé</th><th className="num">Quantité</th><th className="num">PU moyen</th><th className="num">Montant</th><th className="num">Coût d&apos;achat</th><th className="num">Marge</th><th className="num">Taux</th></tr>
                  </thead>
                  <tbody>
                    {[...byItem.values()].sort((a, b) => b.amount - a.amount).map((r) => (
                      <tr key={`${r.sku}-${r.label}`}>
                        <td>{r.sku}</td><td className="cell-wrap">{r.label}</td>
                        <td className="num">{r.qty.toLocaleString("fr-FR")}</td>
                        <td className="num">{amount(r.qty ? r.amount / r.qty : 0)}</td>
                        <td className="num">{amount(r.amount)}</td>
                        <td className="num">{amount(r.cost)}</td>
                        <td className="num">{amount(r.margin)}</td>
                        <td className="num">{r.amount ? `${((r.margin / r.amount) * 100).toFixed(1).replace(".", ",")} %` : "—"}</td>
                      </tr>
                    ))}
                    {byItem.size === 0 && <tr><td colSpan={8} className="empty-cell">Aucune vente sur la période.</td></tr>}
                  </tbody>
                </table>
              )}
            </div>
          </section>

          <section className="card">
            <header className="card-head"><div><h2>Objectif journalier — {selected.rep.name}</h2><p>Réalisé, objectif et écart jour par jour.</p></div></header>
            <div className="table-wrap">
              <table className="tbl tbl-compact">
                <thead><tr><th>Jour</th><th className="num">Ventes HT</th><th className="num">Objectif</th><th className="num">Écart</th><th className="num">Atteinte</th></tr></thead>
                <tbody>
                  {selected.days.map((d) => (
                    <tr key={d.date}>
                      <td>{new Date(`${d.date}T12:00:00Z`).toLocaleDateString("fr-FR", { weekday: "short", day: "2-digit", month: "2-digit" })}</td>
                      <td className="num">{amount(d.ca)}</td>
                      <td className="num">{amount(d.target)}</td>
                      {gapCell(d.gap)}
                      <td className="num">{d.pct == null ? "—" : `${d.pct.toLocaleString("fr-FR")} %`}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr><th>Total</th><th className="num">{amount(selected.ca)}</th><th className="num">{amount(selected.target)}</th><th className="num">{amount(selected.gap)}</th><th className="num">{selected.pct == null ? "—" : `${selected.pct.toLocaleString("fr-FR")} %`}</th></tr>
                </tfoot>
              </table>
            </div>
          </section>
        </>
      )}
    </Window>
  );
}
