"use client";

import { EntryHint } from "@/components/entry-hint";
import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CheckCircle2, Eye, FileText, Printer, Wallet } from "lucide-react";
import { Window, Flash, Stat, StatRow, fieldInput } from "@/components/window";
import { amount } from "@/lib/format";
import { EditName } from "@/components/record-editor";
import { Spinner } from "@/components/spinner";
import { DocumentPreview } from "@/components/document-preview";
import { createSupplierInvoiceAction } from "../actions";
import { InvoiceCreated, type CreatedInvoice } from "../invoice-created";
import { INV_LABEL, INV_PILL, ORDER_LABEL, ORDER_PILL, type Order, type SupplierInvoice } from "../types";

export function FacturesFournisseursWindow(props: { invoices: SupplierInvoice[]; toInvoice: Order[]; canPay: boolean; isAdmin: boolean }) {
  const router = useRouter();
  const [created, setCreated] = useState<CreatedInvoice | null>(null);
  const [preview, setPreview] = useState<CreatedInvoice | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [, startTransition] = useTransition();

  function generate(o: Order) {
    setError(null);
    setCreated(null);
    setPendingId(o.id);
    startTransition(async () => {
      const res = await createSupplierInvoiceAction({ supplierId: o.supplierId, orderId: o.id });
      setPendingId(null);
      if (!res.ok) setError(res.error ?? "Erreur.");
      else {
        if (res.invoiceId && res.reference) setCreated({ id: res.invoiceId, reference: res.reference });
        router.refresh();
      }
    });
  }

  const [filter, setFilter] = useState<"OPEN" | "ALL">("OPEN");
  const [search, setSearch] = useState("");
  const list = useMemo(() => {
    const q = search.trim().toLowerCase();
    return props.invoices.filter((i) => (filter === "ALL" || i.status !== "PAID") && (!q || i.reference.toLowerCase().includes(q) || i.supplier.toLowerCase().includes(q)));
  }, [props.invoices, filter, search]);
  const debt = props.invoices.reduce((s, i) => s + (i.total - i.paid), 0);
  const unpaid = props.invoices.filter((i) => i.status !== "PAID").length;

  return (
    <Window domain="achats" eyebrow="Achats" title="Factures fournisseurs" subtitle="Factures issues des commandes réceptionnées et leur état de paiement." icon={FileText}>
      <StatRow>
        <Stat label="Dettes fournisseurs" value={`${amount(debt)} FCFA`} tone={debt > 0 ? "red" : "green"} />
        <Stat label="Factures non soldées" value={unpaid} />
      </StatRow>
      <Flash error={error} />
      <DocumentPreview doc={preview} onClose={() => setPreview(null)} purchase />
      <InvoiceCreated invoice={created} />
      {props.canPay && (
        <section className="card">
          <header className="card-head">
            <div><h2>Réceptions à facturer</h2><p>{props.toInvoice.length} commande(s) réceptionnée(s) sans facture.</p></div>
          </header>
          <EntryHint debit="601 Achats · 445 TVA récupérable" credit="401 Fournisseurs (compte du fournisseur)" />
          <div className="table-wrap">
            <table className="tbl">
              <thead><tr><th>Commande</th><th>Fournisseur</th><th>Date</th><th className="num">Total HT commandé</th><th>Statut</th><th /></tr></thead>
              <tbody>
                {props.toInvoice.map((o) => (
                  <tr key={o.id}>
                    <td className="cell-strong num">{o.reference}</td>
                    <td className="cell-strong">
                      {o.supplier}
                      {/* Aperçu de ce qui sera facturé, avant de générer la pièce. */}
                      {o.lines.filter((l) => l.received > 0).map((l) => (
                        <div key={l.id} className="cell-muted" style={{ fontWeight: 400 }}>{l.received} × {l.item} à {amount(l.unitPrice)} HT</div>
                      ))}
                    </td>
                    <td className="cell-muted">{o.date}</td>
                    <td className="num cell-strong">{amount(o.total)}</td>
                    <td><span className={`pill ${ORDER_PILL[o.status] ?? "gray"}`}><i />{ORDER_LABEL[o.status] ?? o.status}</span></td>
                    <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                      <button type="button" className="btn btn-primary btn-sm" disabled={pendingId !== null} onClick={() => generate(o)}>
                        {pendingId === o.id ? <Spinner size={13} /> : <CheckCircle2 size={13} />} Générer la facture
                      </button>
                    </td>
                  </tr>
                ))}
                {props.toInvoice.length === 0 && <tr><td colSpan={6} style={{ textAlign: "center", padding: 20, color: "var(--muted)" }}>Rien à facturer. Réceptionnez d&apos;abord une <Link href="/achats">commande fournisseur</Link>.</td></tr>}
              </tbody>
            </table>
          </div>
        </section>
      )}
      <section className="card">
        <header className="card-head">
          <div><h2>Factures</h2><p>{list.length} facture(s).</p></div>
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <nav className="seg" aria-label="Filtre">
              <button className={filter === "OPEN" ? "is-active" : undefined} aria-pressed={filter === "OPEN"} onClick={() => setFilter("OPEN")}>À payer</button>
              <button className={filter === "ALL" ? "is-active" : undefined} aria-pressed={filter === "ALL"} onClick={() => setFilter("ALL")}>Toutes</button>
            </nav>
            <input aria-label="Rechercher" style={{ ...fieldInput, width: 190, padding: "7px 10px", fontSize: 12 }} placeholder="Référence, fournisseur…" value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
        </header>
        <div className="table-wrap">
          <table className="tbl">
            <thead><tr><th>Référence</th><th>Fournisseur</th><th>Date</th><th>Échéance</th><th className="num">Total TTC</th><th className="num">Payé</th><th className="num">Reste</th><th>Statut</th><th /></tr></thead>
            <tbody>
              {list.map((i) => (
                <tr key={i.id}>
                  <td className="cell-strong num">{i.reference}</td>
                  <td className="cell-strong">{i.supplier}</td>
                  <td className="cell-muted">{i.date}</td>
                  <td className="cell-muted">{i.dueDate}</td>
                  <td className="num cell-strong">{amount(i.total)}</td>
                  <td className="num">{amount(i.paid)}</td>
                  <td className="num cell-strong">{amount(Math.max(0, i.total - i.paid))}</td>
                  <td><span className={`pill ${INV_PILL[i.status] ?? "gray"}`}><i />{INV_LABEL[i.status] ?? i.status}</span></td>
                  <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                    <button type="button" className="btn btn-secondary btn-sm" style={{ marginRight: 6 }} onClick={() => setPreview({ id: i.id, reference: i.reference })}><Eye size={13} /> Aperçu</button>
                    <Link className="icon-btn" href={`/apercu/achat/${i.id}`} title={`Choisir l'impression A4 ou 80 mm pour ${i.reference}`} aria-label={`Impression ${i.reference}`}
                      style={{ display: "inline-grid", marginRight: 6, verticalAlign: "middle", color: "var(--accent-strong)" }}><Printer size={14} /></Link>
                    {props.isAdmin && <span style={{ marginRight: 8 }}><EditName kind="supplierInvoice" id={i.id}>Modifier</EditName></span>}
                    {i.status !== "PAID" && props.canPay && (
                      <Link className="btn btn-secondary btn-sm" href={`/achats/reglements?facture=${i.id}`}><Wallet size={13} /> Payer</Link>
                    )}
                  </td>
                </tr>
              ))}
              {list.length === 0 && <tr><td colSpan={9} style={{ textAlign: "center", padding: 28, color: "var(--muted)" }}>Aucune facture pour le moment.</td></tr>}
            </tbody>
          </table>
        </div>
      </section>
    </Window>
  );
}
