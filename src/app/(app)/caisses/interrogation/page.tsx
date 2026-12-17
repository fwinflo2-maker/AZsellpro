import Link from "next/link";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import Form from "next/form";
import { ArrowDownToLine, ArrowUpFromLine, FileDown, Search, ShoppingBag, Wallet } from "lucide-react";
import { Window, Stat, StatRow, fieldInput } from "@/components/window";
import { amount, dateFr } from "@/lib/format";
import { getSessionContext, scopeAgencyIds } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { COUNTER_CUSTOMER_CODE } from "@/lib/sales";
import { listSalesReps } from "@/lib/sales-reps";
import { canInterrogateCash } from "@/lib/classic-home";
import {
  CUSTOMER_FAMILY_LABELS,
  loadCashBalance,
  loadCashMovements,
  loadSalesQuery,
  resolvePeriod,
  SALES_GROUPS,
  type CustomerFamily,
  type SalesGroupBy,
} from "./data";
import { ComboSelect } from "@/components/combo-select";
import { loadCashSummary } from "./summary";
import { SummaryView } from "./summary-view";

import { EditName } from "@/components/record-editor";
import { canEditValidated } from "@/lib/admin-invoice-edit";

export const instant = false;

const FAMILIES = Object.entries(CUSTOMER_FAMILY_LABELS) as [CustomerFamily, string][];
const DIRECTIONS = [
  { value: "", label: "Entrées et sorties" },
  { value: "IN", label: "Entrées uniquement" },
  { value: "OUT", label: "Sorties uniquement" },
] as const;
const firstValue = (value: string | string[] | undefined) => Array.isArray(value) ? value[0] ?? "" : value ?? "";

export default async function CashInterrogationPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await connection();
  const ctx = await getSessionContext();
  if (!ctx?.companyId) redirect("/connexion");
  if (!canInterrogateCash(ctx)) redirect("/espace");
  const isAdmin = canEditValidated(ctx);

  const sp = await searchParams;
  const get = (key: string) => firstValue(sp[key]);
  const { from, to, adjusted, range } = resolvePeriod(get("du"), get("au"));
  const view = get("vue") === "caisse" ? "caisse" : get("vue") === "synthese" ? "synthese" : "ventes";
  const allAgencyIds = scopeAgencyIds(ctx);
  const [agencies, allRegisters, reps, categories, items, customers] = await Promise.all([
    prisma.agency.findMany({
      where: { id: { in: allAgencyIds }, companyId: ctx.companyId },
      select: { id: true, code: true, name: true },
      orderBy: { code: "asc" },
    }),
    prisma.cashRegister.findMany({
      where: { agencyId: { in: allAgencyIds }, agency: { companyId: ctx.companyId } },
      select: { id: true, code: true, name: true, agencyId: true, agency: { select: { name: true } } },
      orderBy: [{ agency: { code: "asc" } }, { code: "asc" }],
    }),
    listSalesReps(ctx.companyId, { agencyIds: allAgencyIds }),
    prisma.itemCategory.findMany({
      where: { companyId: ctx.companyId },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
    prisma.item.findMany({
      where: { companyId: ctx.companyId },
      select: { id: true, sku: true, name: true },
      orderBy: { name: "asc" },
      take: 3000,
    }),
    prisma.customer.findMany({
      where: { companyId: ctx.companyId },
      select: { id: true, code: true, name: true },
      orderBy: { name: "asc" },
      take: 3000,
    }),
  ]);
  const rawAgencyId = get("agence");
  const agencyId = agencies.some((a) => a.id === rawAgencyId) ? rawAgencyId : "";
  const agencyIds = agencyId ? [agencyId] : allAgencyIds;
  const registers = allRegisters.filter((r) => !agencyId || r.agencyId === agencyId);
  const rawRegisterId = get("caisse");
  const registerId = registers.some((r) => r.id === rawRegisterId) ? rawRegisterId : "";
  const registerDropped = view !== "ventes" && !registerId && allRegisters.some((r) => r.id === rawRegisterId);
  const groupOptions = SALES_GROUPS;
  const rawGroup = get("groupe");
  const groupBy = groupOptions.some((g) => g.value === rawGroup) ? rawGroup as SalesGroupBy : "article";
  const rawFamily = get("famille");
  const family = FAMILIES.some(([value]) => value === rawFamily) ? rawFamily as CustomerFamily : "";
  const categoryId = categories.some((c) => c.id === get("categorie")) ? get("categorie") : "";
  const itemId = items.some((i) => i.id === get("article")) ? get("article") : "";
  const customerId = customers.some((c) => c.id === get("client")) ? get("client") : "";
  const repId = reps.some((r) => r.id === get("vendeuse")) ? get("vendeuse") : "";
  const rawDirection = get("sens");
  const direction = DIRECTIONS.some((d) => d.value === rawDirection) ? rawDirection as "" | "IN" | "OUT" : "";

  const query = view === "ventes"
    ? await loadSalesQuery({
        companyId: ctx.companyId,
        agencyIds,
        range,
        groupBy,
        filters: { itemId, categoryId, customerId, repId, family },
      })
    : null;
  const cash = view === "caisse"
    ? await loadCashMovements({
        companyId: ctx.companyId,
        agencyIds,
        range,
        registerId,
        direction,
      })
    : null;

  const balance = await loadCashBalance({ companyId: ctx.companyId, agencyIds, range, registerId });
  const balanceStat = <Stat label="Solde en caisse" value={`${amount(balance)} FCFA`} hint={`Au ${dateFr(to)} · sessions non clôturées`} tone="accent" />;

  const summary = view === "synthese"
    ? await loadCashSummary({
        companyId: ctx.companyId, agencyIds, range, registerId,
        filters: { itemId: "", categoryId: "", customerId: "", repId: "", family: "" },
      })
    : null;

  const selectedGroup = SALES_GROUPS.find((g) => g.value === groupBy)?.label ?? "Article";
  const showGroupStock = groupBy === "article" || groupBy === "category";
  const stockText = (v: number | null) => v == null ? "—" : v.toLocaleString("fr-FR", { maximumFractionDigits: 3 });
  const stockStyle = { color: "var(--stock-left)", fontWeight: 700 } as const;
  const selectedAgency = agencies.find((a) => a.id === agencyId);
  const agencyLabel = selectedAgency
    ? `${selectedAgency.code} — ${selectedAgency.name}`
    : agencies.length > 1 ? `Toutes les agences (${agencies.length})` : agencies[0]?.name ?? "Aucune agence";
  const counterCustomer = customers.find((c) => c.code === COUNTER_CUSTOMER_CODE);
  const pdfParams = new URLSearchParams({ vue: view, du: from, au: to });
  if (agencyId) pdfParams.set("agence", agencyId);
  if (view === "ventes") {
    pdfParams.set("groupe", groupBy);
    if (categoryId) pdfParams.set("categorie", categoryId);
    if (itemId) pdfParams.set("article", itemId);
    if (customerId) pdfParams.set("client", customerId);
    if (repId) pdfParams.set("vendeuse", repId);
    if (family) pdfParams.set("famille", family);
  } else {
    if (registerId) pdfParams.set("caisse", registerId);
    if (direction) pdfParams.set("sens", direction);
  }
  const pdfHref = `/api/caisses/interrogation/pdf?${pdfParams.toString()}`;
  const viewHref = (nextView: "ventes" | "caisse" | "synthese") => {
    const params = new URLSearchParams({ vue: nextView, du: from, au: to });
    if (agencyId) params.set("agence", agencyId);
    if (nextView === "ventes") {
      params.set("groupe", groupBy);
      if (categoryId) params.set("categorie", categoryId);
      if (itemId) params.set("article", itemId);
      if (customerId) params.set("client", customerId);
      if (repId) params.set("vendeuse", repId);
      if (family) params.set("famille", family);
    } else {
      if (registerId) params.set("caisse", registerId);
      if (direction) params.set("sens", direction);
    }
    return `/caisses/interrogation?${params.toString()}`;
  };

  return (
    <Window
      domain="caisses"
      eyebrow="Ventes & trésorerie"
      title="Interrogation de caisse"
      subtitle="Analysez les ventes validées et les mouvements de caisse par période, agence, article, famille de clients et autres critères."
      icon={Search}
      actions={<><a className="btn btn-primary btn-sm no-print" href={pdfHref}><FileDown size={14} /> PDF / Imprimer</a><Link className="btn btn-secondary btn-sm" href="/caisses"><Wallet size={14} /> Sessions de caisse</Link></>}
    >
      <style>{"@media print { @page { size: A4 landscape; margin: 8mm; } .rpt-table thead { display: table-header-group; } .rpt-table tr { break-inside: avoid-page; } }"}</style>
      <nav className="no-print" aria-label="Consultation des ventes et de la caisse" style={{ display: "flex", gap: 8, marginBottom: 14 }}>
        <Link className={`btn btn-sm ${view === "ventes" ? "btn-primary" : "btn-secondary"}`} href={viewHref("ventes")}>
          <ShoppingBag size={14} /> Ventes
        </Link>
        <Link className={`btn btn-sm ${view === "caisse" ? "btn-primary" : "btn-secondary"}`} href={viewHref("caisse")}>
          <ArrowDownToLine size={14} /> Mouvements de caisse
        </Link>
        <Link className={`btn btn-sm ${view === "synthese" ? "btn-primary" : "btn-secondary"}`} href={viewHref("synthese")}>
          <Wallet size={14} /> Synthèse complète
        </Link>
      </nav>

      {/* La clé réaligne les champs sur les critères réellement appliqués. */}
      <Form key={pdfParams.toString()} className="card rpt-filters no-print" action="/caisses/interrogation">
        <input type="hidden" name="vue" value={view} />
        <label className="field"><span>Du</span><input style={fieldInput} type="date" name="du" defaultValue={from} /></label>
        <label className="field"><span>Au</span><input style={fieldInput} type="date" name="au" defaultValue={to} /></label>
        {agencies.length > 1 && (
          <label className="field"><span>Agence</span>
            <select style={fieldInput} name="agence" defaultValue={agencyId}>
              <option value="">Toutes les agences</option>
              {agencies.map((a) => <option key={a.id} value={a.id}>{a.code} — {a.name}</option>)}
            </select>
          </label>
        )}
        {view === "ventes" ? (
          <>
            <label className="field"><span>Regrouper par</span>
              <select style={fieldInput} name="groupe" defaultValue={groupBy}>
                {SALES_GROUPS.map((g) => <option key={g.value} value={g.value}>{g.label}</option>)}
              </select>
            </label>
            <label className="field"><span>Famille client</span>
              <select style={fieldInput} name="famille" defaultValue={family}>
                <option value="">Toutes les familles</option>
                {FAMILIES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
            {categories.length > 0 && (
              <label className="field"><span>Famille d&apos;articles</span>
                <select style={fieldInput} name="categorie" defaultValue={categoryId}>
                  <option value="">Toutes</option>
                  {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </label>
            )}
            <label className="field rpt-wide"><span>Article</span>
              <ComboSelect style={fieldInput} name="article" defaultValue={itemId}>
                <option value="">Tous les articles</option>
                {items.map((i) => <option key={i.id} value={i.id}>{i.sku} — {i.name}</option>)}
              </ComboSelect>
            </label>
            <label className="field rpt-wide"><span>Client / acheteur</span>
              <select style={fieldInput} name="client" defaultValue={customerId}>
                <option value="">Tous les clients</option>
                {counterCustomer && <option value={counterCustomer.id}>Client comptoir</option>}
                {customers.filter((c) => c.code !== COUNTER_CUSTOMER_CODE).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </label>
            {reps.length > 0 && (
              <label className="field"><span>Vendeuse</span>
                <select style={fieldInput} name="vendeuse" defaultValue={repId}>
                  <option value="">Toutes</option>
                  {reps.map((r) => <option key={r.id} value={r.id}>{r.name}{r.isActive ? "" : " (inactive)"}</option>)}
                </select>
              </label>
            )}
          </>
        ) : (
          <>
            <label className="field"><span>Caisse</span>
              <select style={fieldInput} name="caisse" defaultValue={registerId}>
                <option value="">Toutes les caisses</option>
                {registers.map((r) => <option key={r.id} value={r.id}>{r.code} — {r.name} ({r.agency.name})</option>)}
              </select>
            </label>
            {view === "caisse" && <label className="field"><span>Sens du mouvement</span>
              <select style={fieldInput} name="sens" defaultValue={direction}>
                {DIRECTIONS.map((d) => <option key={d.value || "all"} value={d.value}>{d.label}</option>)}
              </select>
            </label>}
          </>
        )}
        <button type="submit" className="btn btn-primary">Afficher</button>
      </Form>

      {adjusted && <p className="rpt-note no-print" role="status">La date « Au » précédait la date « Du » : période affichée du {dateFr(from)} au {dateFr(to)}.</p>}
      {registerDropped && <p className="rpt-note no-print" role="status">La caisse choisie n&apos;appartient pas à cette agence : toutes les caisses de l&apos;agence sont affichées.</p>}

      {query && (
        <div className="rpt-main">
          <p className="print-only rpt-print-meta">Période : {dateFr(from)} au {dateFr(to)} · {agencyLabel} · Regroupement : {selectedGroup}</p>
          <StatRow>
            {balanceStat}
            <Stat label="Ventes HT nettes" value={`${amount(query.totalAmount)} FCFA`} hint="Factures validées moins avoirs" tone="accent" />
            <Stat label="Pièces" value={query.totalDocuments.toLocaleString("fr-FR")} hint={`${query.totalCreditNotes.toLocaleString("fr-FR")} avoir(s) inclus` } />
            <Stat label="Quantité nette" value={query.totalQuantity.toLocaleString("fr-FR", { maximumFractionDigits: 3 })} />
            <Stat label="Lignes de vente" value={query.totalLines.toLocaleString("fr-FR")} />
          </StatRow>
          <section className="card rpt-sheet">
            <header className="card-head"><div><h2>Répartition par {selectedGroup.toLowerCase()}</h2><p>{query.groups.length} regroupement(s) · montants HT nets des avoirs.</p></div></header>
            <div className="table-wrap">
              <table className="tbl tbl-compact rpt-table">
                <thead><tr><th>Référence</th><th>{selectedGroup}</th><th className="num">Pièces</th><th className="num">Avoirs</th><th className="num">Quantité nette</th><th className="num">Montant HT net</th>{showGroupStock && <th className="num" style={stockStyle}>Stock restant</th>}</tr></thead>
                <tbody>
                  {query.groups.map((row) => (
                    <tr key={row.key}>
                      <td className="cell-muted">{row.reference || "—"}</td>
                      <td className="cell-strong">{row.label}</td>
                      <td className="num">{row.documents.toLocaleString("fr-FR")}</td>
                      <td className="num">{row.creditNotes.toLocaleString("fr-FR")}</td>
                      <td className="num">{row.quantity.toLocaleString("fr-FR", { maximumFractionDigits: 3 })}</td>
                      <td className="num cell-strong">{amount(row.amount)}</td>
                      {showGroupStock && <td className="num" style={stockStyle}>{stockText(row.stock)}</td>}
                    </tr>
                  ))}
                  {query.groups.length === 0 && <tr><td colSpan={showGroupStock ? 7 : 6} style={{ textAlign: "center", padding: 24, color: "var(--muted)" }}>Aucune vente validée pour ces critères.</td></tr>}
                </tbody>
              </table>
            </div>
          </section>
          <section className="card rpt-sheet">
            <header className="card-head"><div><h2>Détail des ventes</h2><p>{query.details.length.toLocaleString("fr-FR")} ligne(s) affichée(s) sur {query.totalLines.toLocaleString("fr-FR")} · stock restant au {dateFr(to)}, dans l&apos;agence de la vente.</p></div></header>
            {query.truncated && <p className="rpt-note">Affichage limité aux 500 premières lignes : resserrez la période ou les critères pour consulter le détail complet.</p>}
            <div className="table-wrap">
              <table className="tbl tbl-compact rpt-table">
                <thead><tr><th>Date</th><th>Pièce</th><th>Type</th><th>Agence</th><th>Client / acheteur</th><th>Famille</th><th>Vendeuse</th><th>Article</th><th className="num">Qté</th><th className="num">Montant HT</th><th className="num" style={stockStyle}>Stock restant</th></tr></thead>
                <tbody>
                  {query.details.map((line, index) => (
                    <tr key={`${line.documentId}-${line.itemId ?? line.label}-${index}`}>
                      <td className="cell-muted">{dateFr(line.date)}</td>
                      <td>{line.reference}</td>
                      <td>{line.isCreditNote ? "Avoir" : "Facture"}</td>
                      <td>{line.agencyLabel}</td>
                      <td>{line.customerLabel}</td>
                      <td>{line.familyLabel}</td>
                      <td>{line.repLabel}</td>
                      <td>{line.sku !== "—" ? `${line.sku} — ` : ""}{line.label}</td>
                      <td className="num">{line.quantity.toLocaleString("fr-FR", { maximumFractionDigits: 3 })}</td>
                      <td className="num">{amount(line.amount)}</td>
                      <td className="num" style={stockStyle}>{stockText(line.stock)}</td>
                    </tr>
                  ))}
                  {query.details.length === 0 && <tr><td colSpan={11} style={{ textAlign: "center", padding: 24, color: "var(--muted)" }}>Aucune ligne de vente pour ces critères.</td></tr>}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {summary && (
        <SummaryView summary={summary} meta={`Période : ${dateFr(from)} au ${dateFr(to)} · ${agencyLabel}`} />
      )}

      {cash && (
        <div className="rpt-main">
          <p className="print-only rpt-print-meta">Période : {dateFr(from)} au {dateFr(to)} · {agencyLabel}{registerId ? ` · Caisse : ${registers.find((r) => r.id === registerId)?.name ?? "sélectionnée"}` : ""}</p>
          <StatRow>
            {balanceStat}
            <Stat label="Mouvements" value={cash.totalCount.toLocaleString("fr-FR")} />
            <Stat label="Entrées" value={`${amount(cash.totalIn)} FCFA`} tone="green" />
            <Stat label="Sorties" value={`${amount(cash.totalOut)} FCFA`} tone="red" />
            <Stat label="Net de la période" value={`${amount(cash.totalIn - cash.totalOut)} FCFA`} tone="accent" />
          </StatRow>
          <section className="card rpt-sheet">
            <header className="card-head"><div><h2>Mouvements de caisse</h2><p>Entrées et sorties · {agencyLabel} · du {dateFr(from)} au {dateFr(to)}.</p></div></header>
            {cash.truncated && <p className="rpt-note">Affichage limité aux 5 000 mouvements les plus récents : réduisez la période ou sélectionnez une caisse.</p>}
            <div className="table-wrap">
              <table className="tbl tbl-compact rpt-table">
                <thead><tr><th>Date / heure</th><th>Agence</th><th>Caisse</th><th>Session</th><th>Mouvement</th><th>Motif</th><th>Référence</th><th>Opérateur</th><th className="num">Montant</th><th className="num">Solde après</th></tr></thead>
                <tbody>
                  {cash.rows.map((row) => (
                    <tr key={row.id}>
                      <td className="cell-muted">{row.date}</td>
                      <td>{row.agency}</td>
                      <td>{row.register}</td>
                      <td>{row.session}</td>
                      <td style={{ color: row.direction === "IN" ? "var(--green)" : "var(--red)", fontWeight: 650 }}>
                        {row.direction === "IN" ? <><ArrowDownToLine size={13} /> Entrée</> : <><ArrowUpFromLine size={13} /> Sortie</>}
                      </td>
                      <td>{row.reason}{isAdmin && <span style={{ marginLeft: 8 }}><EditName kind="cashMovement" id={row.id}>Modifier</EditName></span>}</td>
                      <td>{row.reference}</td>
                      <td>{row.operator}</td>
                      <td className="num">{amount(row.amount)}</td>
                      <td className="num cell-strong">{amount(row.balanceAfter)}</td>
                    </tr>
                  ))}
                  {cash.rows.length === 0 && <tr><td colSpan={10} style={{ textAlign: "center", padding: 24, color: "var(--muted)" }}>Aucun mouvement de caisse pour ces critères.</td></tr>}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}
    </Window>
  );
}
