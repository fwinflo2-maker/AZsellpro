"use client";

import { EntryHint } from "@/components/entry-hint";
import { DeleteButton } from "@/components/delete-button";
import { DraftEditor } from "@/components/draft-editor";
import { rowEdit } from "@/components/popup";
import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CheckCircle2, ClipboardList, FileDown, PackageCheck, RotateCcw, Send, Pencil } from "lucide-react";
import { Window, Flash, Stat, StatRow, fieldInput } from "@/components/window";
import { Spinner } from "@/components/spinner";
import { amount } from "@/lib/format";
import { InvoiceCreated, type CreatedInvoice } from "./invoice-created";
import { invoiceOrderAction, orderPurchaseOrderAction, receivePurchaseOrderAction } from "./actions";
import { ORDER_LABEL, ORDER_PILL, isReturnable, type Order } from "./types";

const FILTERS = [
  { key: "ACTIVE", label: "À traiter" },
  { key: "ALL", label: "Toutes" },
] as const;

export function CommandesWindow(props: { orders: Order[]; canCreate: boolean; canEdit: boolean; canValidate: boolean; isAdmin: boolean }) {
  const router = useRouter();
  const [filter, setFilter] = useState<"ACTIVE" | "ALL">("ACTIVE");
  const [search, setSearch] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [draftId, setDraftId] = useState<string | null>(null);
  const [created, setCreated] = useState<CreatedInvoice | null>(null);
  const [, startTransition] = useTransition();

  const toProcess = (o: Order) => ["DRAFT", "ORDERED", "PARTIALLY_RECEIVED", "RECEIVED"].includes(o.status);
  const list = useMemo(() => {
    const q = search.trim().toLowerCase();
    return props.orders.filter((o) => (filter === "ALL" || toProcess(o)) && (!q || o.reference.toLowerCase().includes(q) || o.supplier.toLowerCase().includes(q)));
  }, [props.orders, filter, search]);

  function run(id: string, action: () => Promise<{ ok: boolean; error?: string; reference?: string; invoiceId?: string }>, msg: string) {
    setError(null);
    setNotice(null);
    setCreated(null);
    setPendingId(id);
    startTransition(async () => {
      const res = await action();
      setPendingId(null);
      if (!res.ok) setError(res.error ?? "Erreur.");
      else {
        if (res.invoiceId && res.reference) setCreated({ id: res.invoiceId, reference: res.reference });
        else setNotice(res.reference ? `${msg} (${res.reference}).` : `${msg}.`);
        router.refresh();
      }
    });
  }

  const drafts = props.orders.filter((o) => o.status === "DRAFT").length;
  const toReceive = props.orders.filter((o) => o.status === "ORDERED" || o.status === "PARTIALLY_RECEIVED").length;
  const toInvoice = props.orders.filter((o) => o.status === "RECEIVED").length;

  return (
    <Window
      domain="achats"
      eyebrow="Achats"
      title="Commandes fournisseurs"
      subtitle="Suivi des bons de commande : envoi au fournisseur → réception (entrée en stock) → facturation."
      icon={ClipboardList}
      actions={props.canCreate ? <Link className="btn btn-primary btn-sm" href="/achats/nouvelle-commande">Nouvelle commande</Link> : undefined}
    >
      <Flash notice={notice} error={error} />
      <InvoiceCreated invoice={created} showLink />
      {draftId && <DraftEditor kind="purchase" id={draftId} onClose={() => setDraftId(null)} />}
      <StatRow>
        <Stat label="Brouillons à envoyer" value={drafts} tone={drafts ? "amber" : undefined} />
        <Stat label="En attente de réception" value={toReceive} tone={toReceive ? "accent" : undefined} />
        <Stat label="Reçues à facturer" value={toInvoice} tone={toInvoice ? "amber" : undefined} />
      </StatRow>

      <section className="card">
        <header className="card-head">
          <div><h2>Bons de commande</h2><p>{list.length} commande(s).</p></div>
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <nav className="seg" aria-label="Filtre">
              {FILTERS.map((f) => (
                <button key={f.key} className={filter === f.key ? "is-active" : undefined} aria-pressed={filter === f.key} onClick={() => setFilter(f.key)}>{f.label}</button>
              ))}
            </nav>
            <input aria-label="Rechercher" style={{ ...fieldInput, width: 190, padding: "7px 10px", fontSize: 12 }} placeholder="Référence, fournisseur…" value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
        </header>
        <EntryHint debit="311 Marchandises (réception) · 601 et 445 (facturation)" credit="6031 Variation de stock (réception) · 401 Fournisseurs (facturation)" />
        <div className="table-wrap">
          <table className="tbl">
            <thead><tr><th>Référence</th><th>Fournisseur</th><th>Date</th><th>Livraison</th><th className="num">Total HT</th><th>Statut</th><th>Agence</th><th /></tr></thead>
            <tbody>
              {list.map((o) => {
                const busy = pendingId === o.id;
                return (
                  <tr key={o.id} {...rowEdit(o.status === "DRAFT" && props.canCreate && (() => setDraftId(o.id)))}>
                    <td className="cell-strong num">{o.reference}</td>
                    <td className="cell-strong">{o.supplier}</td>
                    <td className="cell-muted">{o.date}</td>
                    <td className="cell-muted">{o.expected}</td>
                    <td className="num cell-strong">{amount(o.total)}</td>
                    <td><span className={`pill ${ORDER_PILL[o.status] ?? "gray"}`}><i />{ORDER_LABEL[o.status] ?? o.status}</span></td>
                    <td className="cell-muted">{o.agency}</td>
                    <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                      <a className="icon-btn" href={`/api/achats/${o.id}/pdf?kind=order`} download title={`Télécharger ${o.reference}.pdf`} aria-label={`PDF ${o.reference}`}
                        style={{ display: "inline-grid", marginRight: 6, verticalAlign: "middle", color: "var(--accent-strong)" }}>
                        <FileDown size={14} />
                      </a>
                      {o.status === "DRAFT" && props.canValidate && (
                        <button className="btn btn-secondary btn-sm" disabled={busy} onClick={() => run(o.id, () => orderPurchaseOrderAction(o.id), `Commande ${o.reference} envoyée`)}>
                          {busy ? <Spinner size={13} /> : <Send size={13} />} Envoyer
                        </button>
                      )}
                      {o.status === "DRAFT" && props.canCreate && <DeleteButton kind="purchaseDraft" id={o.id} name={o.reference} />}
                      {o.status === "DRAFT" && props.canCreate && <button type="button" className="icon-btn" title="Modifier le brouillon" aria-label={`Modifier ${o.reference}`} onClick={() => setDraftId(o.id)}><Pencil size={14} /></button>}
                      {(o.status === "ORDERED" || o.status === "PARTIALLY_RECEIVED") && props.canValidate && (
                        <button className="btn btn-secondary btn-sm" disabled={busy} onClick={() => run(o.id, () => receivePurchaseOrderAction(o.id), `Réception de ${o.reference} enregistrée`)}>
                          {busy ? <Spinner size={13} /> : <PackageCheck size={13} />} Réceptionner
                        </button>
                      )}
                      {(o.status === "RECEIVED" || o.status === "PARTIALLY_RECEIVED" || ((o.status === "DRAFT" || o.status === "ORDERED") && props.canValidate)) && props.canCreate && (
                        <button className="btn btn-primary btn-sm" style={{ marginLeft: 4 }} disabled={busy}
                          onClick={() => run(o.id, () => invoiceOrderAction(o.id), "Facture fournisseur créée")}>
                          {busy ? <Spinner size={13} /> : <CheckCircle2 size={13} />} Facturer
                        </button>
                      )}
                      {props.isAdmin && o.status !== "DRAFT" && o.status !== "CANCELLED" && (
                        <button type="button" className="btn btn-secondary btn-sm" style={{ marginLeft: 4 }} onClick={() => setDraftId(o.id)}><Pencil size={13} /> Modifier</button>
                      )}
                      {isReturnable(o) && (props.canEdit || props.canValidate) && (
                        <Link className="btn btn-secondary btn-sm" style={{ marginLeft: 4 }} href={`/achats/retours?commande=${o.id}`} title="Retourner des articles au fournisseur">
                          <RotateCcw size={13} /> Retour
                        </Link>
                      )}
                    </td>
                  </tr>
                );
              })}
              {list.length === 0 && <tr><td colSpan={8} style={{ textAlign: "center", padding: 28, color: "var(--muted)" }}>Aucune commande {filter === "ACTIVE" ? "à traiter" : ""}.</td></tr>}
            </tbody>
          </table>
        </div>
      </section>
    </Window>
  );
}
