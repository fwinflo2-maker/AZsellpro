import Form from "next/form";
import type { ReactNode } from "react";
import Link from "next/link";
import { connection } from "next/server";
import { notFound, redirect } from "next/navigation";
import { FileBarChart2 } from "lucide-react";
import { getSessionContext, scopeAgencyIds } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { amount, dateFr } from "@/lib/format";
import { Window, Stat, StatRow, fieldInput } from "@/components/window";
import {
  AGING_BUCKETS, STOCK_REPORTS, groupByCategory, itemLedger, movementsByDate, salesQuantities,
  stockAging, stockIssues, stockPerItem, type StockReportSlug,
} from "@/lib/stock-reports";
import { canSeeCost } from "../../data";
import { MOVEMENT_REASON_LABEL } from "../../types";
import { PrintButton } from "../print-button";
import { ComboSelect } from "@/components/combo-select";

export const instant = false;

type SP = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
const qty = (v: number) => v.toLocaleString("fr-FR", { maximumFractionDigits: 3 });
const reasonLabel = (r: string) => MOVEMENT_REASON_LABEL[r] ?? (r || "—");
const parseDay = (s: string, end: boolean) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const d = new Date(`${s}T${end ? "23:59:59.999" : "00:00:00"}`);
  return Number.isNaN(d.getTime()) ? null : d;
};
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export default async function StockReportPage({ params, searchParams }: { params: Promise<{ rapport: string }>; searchParams: Promise<SP> }) {
  const { rapport } = await params;
  const def = STOCK_REPORTS.find((r) => r.slug === rapport);
  if (!def) notFound();
  const slug = def.slug as StockReportSlug;

  await connection();
  const ctx = await getSessionContext();
  if (!ctx?.companyId) redirect("/connexion");
  const priceListOnly = slug === "liste-prix-vente";
  if (!ctx.can("stock", "view") && !(priceListOnly && (ctx.can("sales", "view") || ctx.can("pos", "view")))) redirect("/espace");
  const cost = canSeeCost(ctx);

  const sp = await searchParams;
  const now = new Date();
  const from = parseDay(one(sp.du), false) ?? new Date(now.getFullYear(), now.getMonth(), 1);
  const to = parseDay(one(sp.au), true) ?? new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
  const myAgencies = scopeAgencyIds(ctx);
  const agencyParam = one(sp.agence);
  const agencyIds = agencyParam && myAgencies.includes(agencyParam) ? [agencyParam] : myAgencies;
  const scope = { companyId: ctx.companyId, agencyIds };

  const [company, agencies] = await Promise.all([
    prisma.company.findUnique({ where: { id: ctx.companyId }, select: { name: true } }),
    prisma.agency.findMany({ where: { id: { in: myAgencies } }, select: { id: true, code: true, name: true }, orderBy: { code: "asc" } }),
  ]);
  const agencyCode = new Map(agencies.map((a) => [a.id, a.code]));
  const scopeLabel = agencyParam && agencyIds.length === 1 ? agencies.find((a) => a.id === agencyParam)?.name ?? "" : agencies.length > 1 ? "Toutes mes agences" : agencies[0]?.name ?? "";

  const usesPeriod = slug === "sorties" || slug === "par-date" || slug === "fiche-stock";
  const usesAgency = !priceListOnly;
  const periodLabel = `du ${dateFr(from)} au ${dateFr(to)}`;

  const body = await renderReport();

  return (
    <Window
      domain="stocks"
      eyebrow="Stock · Rapports"
      title={def.label}
      subtitle={def.help}
      icon={FileBarChart2}
      actions={<PrintButton />}
    >
      <nav className="no-print" style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
        {STOCK_REPORTS.filter((r) => ctx.can("stock", "view") || r.slug === "liste-prix-vente").map((r) => (
          <Link key={r.slug} href={`/stocks/rapports/${r.slug}`} className={`btn btn-sm ${r.slug === slug ? "btn-primary" : ""}`}>{r.short}</Link>
        ))}
      </nav>

      {(usesPeriod || usesAgency) && (
        <Form action={`/stocks/rapports/${rapport}`} className="card no-print" style={{ padding: 12, display: "flex", flexWrap: "wrap", gap: 10, alignItems: "flex-end" }}>
          {usesPeriod && (
            <>
              <label style={{ display: "grid", gap: 4, fontSize: 12 }}>Du<input type="date" name="du" defaultValue={ymd(from)} style={fieldInput} /></label>
              <label style={{ display: "grid", gap: 4, fontSize: 12 }}>Au<input type="date" name="au" defaultValue={ymd(to)} style={fieldInput} /></label>
            </>
          )}
          {usesAgency && agencies.length > 1 && (
            <label style={{ display: "grid", gap: 4, fontSize: 12 }}>Agence
              <select name="agence" defaultValue={agencyParam} style={fieldInput}>
                <option value="">Toutes mes agences</option>
                {agencies.map((a) => <option key={a.id} value={a.id}>{a.code} · {a.name}</option>)}
              </select>
            </label>
          )}
          {slug === "sorties" && (
            <label style={{ display: "grid", gap: 4, fontSize: 12 }}>Motif
              <select name="motif" defaultValue={one(sp.motif)} style={fieldInput}>
                <option value="">Tous les motifs</option>
                {["sale", "pos_sync", "transfer", "purchase_return", "adjustment", "inventory", "sync_adjustment"].map((r) => <option key={r} value={r}>{reasonLabel(r)}</option>)}
              </select>
            </label>
          )}
          {slug === "fiche-stock" && body.itemOptions && (
            <label style={{ display: "grid", gap: 4, fontSize: 12, minWidth: 260 }}>Article
              <ComboSelect name="article" defaultValue={one(sp.article)} style={fieldInput}>
                <option value="">— Choisir un article —</option>
                {body.itemOptions.map((i) => <option key={i.id} value={i.id}>{i.sku} · {i.name}</option>)}
              </ComboSelect>
            </label>
          )}
          <button type="submit" className="btn btn-primary btn-sm">Afficher</button>
        </Form>
      )}

      <section className="card print-sheet" style={{ padding: "16px 20px" }}>
        <header style={{ marginBottom: 10 }}>
          <h2 style={{ margin: 0, fontSize: 17 }}>{def.label}</h2>
          <p style={{ margin: "4px 0 0", color: "var(--muted)", fontSize: 12 }}>
            {company?.name}{usesAgency && scopeLabel ? ` · ${scopeLabel}` : ""}{usesPeriod ? ` · ${periodLabel}` : ` · situation au ${dateFr(now)}`} · quantités et montants en FCFA
          </p>
        </header>
        {body.content}
      </section>
    </Window>
  );

  async function renderReport(): Promise<{ content: ReactNode; itemOptions?: { id: string; sku: string; name: string }[] }> {
    const empty = (msg: string) => <p style={{ color: "var(--muted)", textAlign: "center", padding: 24 }}>{msg}</p>;

    // ── Sorties ──
    if (slug === "sorties") {
      const motif = one(sp.motif);
      const rows = await stockIssues(scope, from, to, motif || undefined);
      const byReason = new Map<string, { q: number; v: number }>();
      for (const r of rows) {
        const g = byReason.get(r.reason) ?? { q: 0, v: 0 };
        g.q += r.quantity; g.v += r.value;
        byReason.set(r.reason, g);
      }
      const totalQ = rows.reduce((s, r) => s + r.quantity, 0);
      const totalV = rows.reduce((s, r) => s + r.value, 0);
      return {
        content: (
          <>
            <StatRow>
              <Stat label="Lignes de sortie" value={rows.length} />
              <Stat label="Quantité sortie" value={qty(totalQ)} />
              {cost && <Stat label="Valeur au coût" value={amount(totalV)} tone="accent" />}
            </StatRow>
            {byReason.size > 0 && (
              <table className="tbl" style={{ minWidth: 0, marginTop: 12 }}>
                <thead><tr><th>Motif</th><th className="num">Quantité</th>{cost && <th className="num">Valeur au coût</th>}</tr></thead>
                <tbody>{[...byReason.entries()].map(([r, g]) => <tr key={r}><td>{reasonLabel(r)}</td><td className="num">{qty(g.q)}</td>{cost && <td className="num">{amount(g.v)}</td>}</tr>)}</tbody>
              </table>
            )}
            {rows.length === 0 ? empty("Aucune sortie de stock sur la période.") : (
              <table className="tbl" style={{ minWidth: 0, marginTop: 14 }}>
                <thead><tr><th>Date</th><th>Pièce</th><th>Agence</th><th>Article</th><th>Motif</th><th className="num">Quantité</th>{cost && <><th className="num">Coût unit.</th><th className="num">Valeur</th></>}</tr></thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.id}>
                      <td>{dateFr(r.date)}</td><td className="cell-muted">{r.reference ?? "—"}</td><td>{agencyCode.get(r.agencyId) ?? "—"}</td>
                      <td className="cell-strong">{r.item}</td><td>{reasonLabel(r.reason)}</td><td className="num">{qty(r.quantity)} {r.unit}</td>
                      {cost && <><td className="num">{amount(r.unitCost)}</td><td className="num">{amount(r.value)}</td></>}
                    </tr>
                  ))}
                  <tr style={{ fontWeight: 700 }}><td colSpan={5}>Total</td><td className="num">{qty(totalQ)}</td>{cost && <><td /><td className="num">{amount(totalV)}</td></>}</tr>
                </tbody>
              </table>
            )}
          </>
        ),
      };
    }

    // ── Par date ──
    if (slug === "par-date") {
      const days = await movementsByDate(scope, from, to);
      const tIn = days.reduce((s, d) => s + d.in, 0);
      const tOut = days.reduce((s, d) => s + d.out, 0);
      return {
        content: (
          <>
            <StatRow>
              <Stat label="Jours avec mouvements" value={days.length} />
              <Stat label="Total entrées" value={qty(tIn)} tone="green" />
              <Stat label="Total sorties" value={qty(tOut)} tone="red" />
              <Stat label="Variation nette" value={qty(tIn - tOut)} tone="accent" />
            </StatRow>
            {days.length === 0 ? empty("Aucun mouvement sur la période.") : (
              <table className="tbl" style={{ minWidth: 0, marginTop: 14 }}>
                <thead><tr><th>Heure</th><th>Pièce</th><th>Agence</th><th>Article</th><th>Motif</th><th className="num">Entrée</th><th className="num">Sortie</th></tr></thead>
                {days.map((d) => (
                  <tbody key={d.day}>
                    <tr style={{ background: "var(--surface-2, #f1f5f9)" }}><td colSpan={7} style={{ fontWeight: 700 }}>{dateFr(d.day)}</td></tr>
                    {d.lines.map((l) => (
                      <tr key={l.id}>
                        <td className="cell-muted">{l.date.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}</td>
                        <td className="cell-muted">{l.reference ?? "—"}</td><td>{agencyCode.get(l.agencyId) ?? "—"}</td>
                        <td className="cell-strong">{l.item}</td><td>{reasonLabel(l.reason)}</td>
                        <td className="num">{l.direction === "IN" ? qty(l.quantity) : ""}</td><td className="num">{l.direction === "OUT" ? qty(l.quantity) : ""}</td>
                      </tr>
                    ))}
                    <tr style={{ fontWeight: 700 }}><td colSpan={5}>Total du {dateFr(d.day)}</td><td className="num">{qty(d.in)}</td><td className="num">{qty(d.out)}</td></tr>
                  </tbody>
                ))}
              </table>
            )}
          </>
        ),
      };
    }

    // ── Fiche de stock ──
    if (slug === "fiche-stock") {
      const itemOptions = await prisma.item.findMany({ where: { companyId: ctx!.companyId!, type: "PRODUCT" }, select: { id: true, sku: true, name: true }, orderBy: { name: "asc" } });
      const itemId = one(sp.article);
      if (!itemId) return { itemOptions, content: empty("Choisissez un article puis cliquez sur « Afficher ».") };
      const led = await itemLedger(scope, itemId, from, to);
      if (!led) return { itemOptions, content: empty("Article introuvable.") };
      return {
        itemOptions,
        content: (
          <>
            <p style={{ margin: "0 0 10px", fontSize: 13 }}>
              <b>{led.item.label}</b>{led.item.category ? ` · ${led.item.category}` : ""}{led.item.unit ? ` · unité ${led.item.unit}` : ""} · seuil mini {qty(led.item.minStock)}
              {cost ? ` · prix d'achat ${amount(led.item.purchasePrice)}` : ""} · prix de vente {amount(led.item.salePrice)}
            </p>
            <StatRow>
              <Stat label="Stock d'ouverture" value={qty(led.opening)} />
              <Stat label="Entrées" value={qty(led.totalIn)} tone="green" />
              <Stat label="Sorties" value={qty(led.totalOut)} tone="red" />
              <Stat label="Stock de clôture" value={qty(led.closing)} tone="accent" />
            </StatRow>
            <table className="tbl" style={{ minWidth: 0, marginTop: 14 }}>
              <thead><tr><th>Date</th><th>Pièce</th><th>Client / fournisseur</th><th>Agence</th><th>Motif</th><th className="num">Entrée</th><th className="num">Sortie</th>{cost && <th className="num">Coût unit.</th>}<th className="num">Solde</th></tr></thead>
              <tbody>
                <tr style={{ fontWeight: 600 }}><td>{dateFr(from)}</td><td colSpan={cost ? 7 : 6}>Stock d&apos;ouverture</td><td className="num">{qty(led.opening)}</td></tr>
                {led.lines.map((l) => (
                  <tr key={l.id}>
                    <td>{dateFr(l.date)}</td><td className="cell-muted">{l.reference ?? "—"}</td><td>{l.party ?? "—"}</td><td>{agencyCode.get(l.agencyId) ?? "—"}</td><td>{reasonLabel(l.reason)}</td>
                    <td className="num">{l.in ? qty(l.in) : ""}</td><td className="num">{l.out ? qty(l.out) : ""}</td>
                    {cost && <td className="num">{l.unitCost != null ? amount(l.unitCost) : ""}</td>}
                    <td className="num" style={{ fontWeight: 600 }}>{qty(l.balance)}</td>
                  </tr>
                ))}
                <tr style={{ fontWeight: 700 }}><td>{dateFr(to)}</td><td colSpan={4}>Stock de clôture</td><td className="num">{qty(led.totalIn)}</td><td className="num">{qty(led.totalOut)}</td>{cost && <td />}<td className="num">{qty(led.closing)}</td></tr>
              </tbody>
            </table>
          </>
        ),
      };
    }

    // ── Ancienneté ──
    if (slug === "anciennete") {
      const rows = await stockAging(scope, now);
      const totals = [0, 0, 0, 0, 0];
      const totalsV = [0, 0, 0, 0, 0];
      for (const r of rows) r.buckets.forEach((b, i) => { totals[i] += b; totalsV[i] += b * r.purchasePrice; });
      return {
        content: rows.length === 0 ? empty("Aucun article en stock.") : (
          <>
            <StatRow>
              {AGING_BUCKETS.map((b, i) => <Stat key={b} label={b} value={qty(totals[i])} hint={cost ? `${amount(totalsV[i])} FCFA au coût` : undefined} tone={i === 4 ? "red" : i === 3 ? "amber" : undefined} />)}
            </StatRow>
            <table className="tbl" style={{ minWidth: 0, marginTop: 14 }}>
              <thead><tr><th>Article</th><th>Dernière entrée</th><th className="num">Stock</th>{AGING_BUCKETS.map((b) => <th key={b} className="num">{b}</th>)}{cost && <th className="num">Valeur</th>}</tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td className="cell-strong">{r.sku} · {r.name}</td><td className="cell-muted">{r.lastIn ? dateFr(r.lastIn) : "—"}</td>
                    <td className="num" style={{ fontWeight: 600 }}>{qty(r.quantity)}</td>
                    {r.buckets.map((b, i) => <td key={i} className="num" style={{ color: b && i >= 3 ? "var(--red)" : undefined }}>{b ? qty(b) : ""}</td>)}
                    {cost && <td className="num">{amount(r.quantity * r.purchasePrice)}</td>}
                  </tr>
                ))}
                <tr style={{ fontWeight: 700 }}><td colSpan={2}>Total</td><td className="num">{qty(totals.reduce((a, b) => a + b, 0))}</td>{totals.map((t, i) => <td key={i} className="num">{qty(t)}</td>)}{cost && <td className="num">{amount(totalsV.reduce((a, b) => a + b, 0))}</td>}</tr>
              </tbody>
            </table>
            <p style={{ color: "var(--muted)", fontSize: 11, marginTop: 8 }}>Méthode PEPS : le stock restant est rattaché aux entrées les plus récentes. Le stock sans entrée tracée est classé dans « +180 j ».</p>
          </>
        ),
      };
    }

    // ── États du stock ──
    if (slug === "avec-prix-achat" || slug === "sans-prix-achat") {
      const withCost = slug === "avec-prix-achat";
      if (withCost && !cost) return { content: empty("Vous n'avez pas le droit de consulter les prix d'achat (droit VOIR_PRIX_ACHAT ou VOIR_MARGES).") };
      const rows = (await stockPerItem(scope)).filter((r) => r.quantity !== 0);
      const groups = groupByCategory(rows);
      const price = (r: (typeof rows)[number]) => (withCost ? r.purchasePrice : r.salePrice);
      const grand = rows.reduce((s, r) => s + r.quantity * price(r), 0);
      return {
        content: rows.length === 0 ? empty("Aucun article en stock.") : (
          <>
            <StatRow>
              <Stat label="Articles en stock" value={rows.length} />
              <Stat label="Quantité totale" value={qty(rows.reduce((s, r) => s + r.quantity, 0))} />
              <Stat label={withCost ? "Valeur au prix d'achat" : "Valeur au prix de vente"} value={amount(grand)} tone="accent" />
            </StatRow>
            <table className="tbl" style={{ minWidth: 0, marginTop: 14 }}>
              <thead><tr><th>Référence</th><th>Désignation</th><th>Unité</th><th className="num">Quantité</th><th className="num">{withCost ? "Prix d'achat" : "Prix de vente"}</th><th className="num">Valeur</th></tr></thead>
              {groups.map(([cat, list]) => {
                const sub = list.reduce((s, r) => s + r.quantity * price(r), 0);
                return (
                  <tbody key={cat}>
                    <tr style={{ background: "var(--surface-2, #f1f5f9)" }}><td colSpan={6} style={{ fontWeight: 700, textTransform: "uppercase", fontSize: 11.5, letterSpacing: 0.6 }}>{cat}</td></tr>
                    {list.map((r) => (
                      <tr key={r.id}>
                        <td className="cell-muted">{r.sku}</td><td className="cell-strong">{r.name}</td><td>{r.unit}</td>
                        <td className="num" style={{ color: r.quantity < 0 ? "var(--red)" : undefined }}>{qty(r.quantity)}</td>
                        <td className="num">{amount(price(r))}</td><td className="num">{amount(r.quantity * price(r))}</td>
                      </tr>
                    ))}
                    <tr style={{ fontWeight: 700 }}><td colSpan={5}>Sous-total {cat}</td><td className="num">{amount(sub)}</td></tr>
                  </tbody>
                );
              })}
              <tbody><tr style={{ fontWeight: 800 }}><td colSpan={5}>Total général</td><td className="num">{amount(grand)}</td></tr></tbody>
            </table>
          </>
        ),
      };
    }

    // ── Liste des prix de vente ──
    if (slug === "liste-prix-vente") {
      const items = await prisma.item.findMany({
        where: { companyId: ctx!.companyId!, isActive: true },
        select: { id: true, sku: true, name: true, salePrice: true, unit: { select: { code: true } }, category: { select: { name: true } } },
        orderBy: { name: "asc" },
      });
      const groups = groupByCategory(items.map((i) => ({ ...i, category: i.category?.name ?? "Sans catégorie" })));
      return {
        content: items.length === 0 ? empty("Aucun article actif.") : (
          <table className="tbl" style={{ minWidth: 0 }}>
            <thead><tr><th style={{ width: 140 }}>Référence</th><th>Désignation</th><th>Unité</th><th className="num" style={{ width: 160 }}>Prix de vente</th></tr></thead>
            {groups.map(([cat, list]) => (
              <tbody key={cat}>
                <tr style={{ background: "var(--surface-2, #f1f5f9)" }}><td colSpan={4} style={{ fontWeight: 700, textTransform: "uppercase", fontSize: 11.5, letterSpacing: 0.6 }}>{cat}</td></tr>
                {list.map((it) => (
                  <tr key={it.id}><td className="cell-muted">{it.sku}</td><td className="cell-strong">{it.name}</td><td>{it.unit?.code ?? ""}</td><td className="num" style={{ fontWeight: 700 }}>{amount(Number(it.salePrice))}</td></tr>
                ))}
              </tbody>
            ))}
          </table>
        ),
      };
    }

    // ── Fiche de besoins ──
    const since = new Date(now.getTime() - 30 * 86_400_000);
    const [stock, sold] = await Promise.all([stockPerItem(scope), salesQuantities(scope, since)]);
    const rows = stock
      .map((r) => {
        const sales30 = sold.get(r.id) ?? 0;
        const target = Math.max(r.minStock, sales30);
        return { ...r, sales30, need: Math.max(0, Math.ceil(target - r.quantity)) };
      })
      .filter((r) => r.need > 0 && (r.quantity <= r.minStock || r.quantity <= 0 || r.sales30 > r.quantity));
    const groups = groupByCategory(rows);
    const est = rows.reduce((s, r) => s + r.need * r.purchasePrice, 0);
    return {
      content: rows.length === 0 ? empty("Aucun besoin : tous les articles sont au-dessus de leur seuil.") : (
        <>
          <StatRow>
            <Stat label="Articles à réapprovisionner" value={rows.length} tone="amber" />
            <Stat label="En rupture" value={rows.filter((r) => r.quantity <= 0).length} tone="red" />
            {cost && <Stat label="Coût estimé" value={amount(est)} tone="accent" />}
          </StatRow>
          <table className="tbl" style={{ minWidth: 0, marginTop: 14 }}>
            <thead><tr><th>Référence</th><th>Désignation</th><th className="num">Stock</th><th className="num">Seuil mini</th><th className="num">Ventes 30 j</th><th className="num">Qté suggérée</th>{cost && <th className="num">Coût estimé</th>}<th style={{ width: 110 }}>Qté commandée</th></tr></thead>
            {groups.map(([cat, list]) => (
              <tbody key={cat}>
                <tr style={{ background: "var(--surface-2, #f1f5f9)" }}><td colSpan={cost ? 8 : 7} style={{ fontWeight: 700, textTransform: "uppercase", fontSize: 11.5, letterSpacing: 0.6 }}>{cat}</td></tr>
                {list.map((r) => (
                  <tr key={r.id}>
                    <td className="cell-muted">{r.sku}</td><td className="cell-strong">{r.name}</td>
                    <td className="num" style={{ color: r.quantity <= 0 ? "var(--red)" : undefined, fontWeight: 600 }}>{qty(r.quantity)}</td>
                    <td className="num">{qty(r.minStock)}</td><td className="num">{qty(r.sales30)}</td>
                    <td className="num" style={{ fontWeight: 700 }}>{qty(r.need)} {r.unit}</td>
                    {cost && <td className="num">{amount(r.need * r.purchasePrice)}</td>}
                    <td style={{ borderBottom: "1px dotted var(--line)" }} />
                  </tr>
                ))}
              </tbody>
            ))}
          </table>
          <p style={{ color: "var(--muted)", fontSize: 11, marginTop: 8 }}>Quantité suggérée = max(seuil minimum, ventes des 30 derniers jours) − stock actuel. Colonne « Qté commandée » à compléter à la main.</p>
        </>
      ),
    };
  }
}
