"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { FileDown, FileText, Wallet } from "lucide-react";
import { Window, Stat, StatRow, fieldInput } from "@/components/window";
import { amount } from "@/lib/format";
import { EditName } from "@/components/record-editor";
import { INV_LABEL, INV_PILL, type SupplierInvoice } from "../types";

export function FacturesFournisseursWindow(props: { invoices: SupplierInvoice[]; canPay: boolean; isAdmin: boolean }) {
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
                    <a className="icon-btn" href={`/api/achats/${i.id}/pdf?kind=invoice`} download title={`Télécharger ${i.reference}.pdf`} aria-label={`PDF ${i.reference}`}
                      style={{ display: "inline-grid", marginRight: 6, verticalAlign: "middle", color: "var(--accent-strong)" }}><FileDown size={14} /></a>
                    {props.isAdmin && <span style={{ marginRight: 8 }}><EditName kind="supplierInvoice" id={i.id}>Modifier</EditName></span>}
                    {i.status !== "PAID" && props.canPay && (
                      <Link className="btn btn-secondary btn-sm" href={`/achats/reglements?facture=${i.id}`}><Wallet size={13} /> Payer</Link>
                    )}
                  </td>
                </tr>
              ))}
              {list.length === 0 && <tr><td colSpan={9} style={{ textAlign: "center", padding: 28, color: "var(--muted)" }}>Aucune facture — elles sont créées depuis « Commandes fournisseurs » (bouton Facturer).</td></tr>}
            </tbody>
          </table>
        </div>
      </section>
    </Window>
  );
}
