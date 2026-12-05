"use client";

import { useMemo, useState, useTransition, type CSSProperties } from "react";
import { CheckCircle2, FileDown, PackageCheck, Plus, RotateCcw, Send, Trash2, X } from "lucide-react";
import { ModulePage } from "@/components/module-page";
import { amount } from "@/lib/format";
import {
  createPurchaseOrderAction,
  orderPurchaseOrderAction,
  receivePurchaseOrderAction,
  returnPurchaseOrderAction,
  createSupplierInvoiceAction,
  paySupplierInvoiceAction,
} from "./actions";
import { Spinner } from "@/components/spinner";

interface OrderLine { id: string; item: string; quantity: number; received: number; unitPrice: number }
interface Order {
  id: string; reference: string; supplier: string; supplierId: string;
  date: string; expected: string; total: number; status: string; agencyId: string;
  lines: OrderLine[];
}
interface SupplierInvoice {
  id: string; reference: string; supplier: string; date: string; dueDate: string;
  total: number; paid: number; status: string; agencyId: string;
}

const ORDER_PILL: Record<string, string> = {
  DRAFT: "gray", ORDERED: "blue", PARTIALLY_RECEIVED: "amber",
  RECEIVED: "teal", INVOICED: "violet", PAID: "green", CANCELLED: "red",
};
const ORDER_LABEL: Record<string, string> = {
  DRAFT: "Brouillon", ORDERED: "Commandée", PARTIALLY_RECEIVED: "Réception partielle",
  RECEIVED: "Réceptionnée", INVOICED: "Facturée", PAID: "Payée", CANCELLED: "Annulée",
};
const INV_PILL: Record<string, string> = { UNPAID: "red", PARTIAL: "amber", PAID: "green" };
const INV_LABEL: Record<string, string> = { UNPAID: "Impayée", PARTIAL: "Partielle", PAID: "Payée" };

const inputStyle: CSSProperties = {
  width: "100%", padding: "8px 10px", borderRadius: 8, border: "1px solid var(--line)",
  background: "var(--surface)", font: "inherit", fontSize: 13, color: "var(--ink)",
};

function OrderForm({ suppliers, items, agencies, defaultAgencyId, canChooseAgency, onClose }: {
  suppliers: { id: string; name: string; code: string }[];
  items: { id: string; name: string; purchasePrice: number }[];
  agencies: { id: string; name: string; code: string }[];
  defaultAgencyId: string;
  canChooseAgency: boolean;
  onClose: () => void;
}) {
  const [supplierId, setSupplierId] = useState(suppliers[0]?.id ?? "");
  const [agencyId, setAgencyId] = useState(defaultAgencyId);
  const [expectedAt, setExpectedAt] = useState("");
  const [lines, setLines] = useState<{ key: number; itemId: string; quantity: number; unitPrice: number }[]>(
    [{ key: 1, itemId: "", quantity: 1, unitPrice: 0 }],
  );
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const nextKey = useMemo(() => Math.max(0, ...lines.map((l) => l.key)) + 1, [lines]);
  const total = lines.reduce((s, l) => s + l.quantity * l.unitPrice, 0);

  function submit() {
    setError(null);
    const payload = lines.filter((l) => l.itemId && l.quantity > 0)
      .map((l) => ({ itemId: l.itemId, quantity: l.quantity, unitPrice: l.unitPrice }));
    if (!supplierId) return setError("Sélectionnez un fournisseur.");
    if (!payload.length) return setError("Ajoutez au moins une ligne.");
    startTransition(async () => {
      const res = await createPurchaseOrderAction({
        supplierId, agencyId, expectedAt: expectedAt || undefined, lines: payload,
      });
      if (res.ok) onClose(); else setError(res.error ?? "Erreur.");
    });
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <header className="modal-head">
          <div><h3>Nouvelle commande fournisseur</h3><p>Brouillon — à envoyer au fournisseur après validation.</p></div>
          <button className="icon-btn" onClick={onClose} aria-label="Fermer"><X size={16} /></button>
        </header>
        <div className="modal-body">
          <div className="form-grid-2">
            <label className="field"><span>Fournisseur</span>
              <select style={inputStyle} value={supplierId} onChange={(e) => setSupplierId(e.target.value)}>
                {suppliers.map((s) => <option key={s.id} value={s.id}>{s.code} — {s.name}</option>)}
              </select>
            </label>
            {canChooseAgency && (
              <label className="field"><span>Agence de livraison</span>
                <select style={inputStyle} value={agencyId} onChange={(e) => setAgencyId(e.target.value)}>
                  {agencies.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                </select>
              </label>
            )}
            <label className="field"><span>Livraison attendue</span>
              <input style={inputStyle} type="date" value={expectedAt} onChange={(e) => setExpectedAt(e.target.value)} />
            </label>
          </div>
          <div className="table-wrap">
            <table className="tbl">
              <thead><tr><th style={{ width: "55%" }}>Article</th><th className="num" style={{ width: 100 }}>Qté</th><th className="num" style={{ width: 130 }}>P.U. HT</th><th className="num" style={{ width: 110 }}>Total HT</th><th style={{ width: 36 }} /></tr></thead>
              <tbody>
                {lines.map((l) => (
                  <tr key={l.key}>
                    <td>
                      <select style={inputStyle} value={l.itemId} onChange={(e) => {
                        const item = items.find((i) => i.id === e.target.value);
                        setLines((ls) => ls.map((x) => x.key === l.key ? { ...x, itemId: e.target.value, unitPrice: item?.purchasePrice ?? x.unitPrice } : x));
                      }}>
                        <option value="">— Article —</option>
                        {items.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
                      </select>
                    </td>
                    <td><input style={inputStyle} type="number" min={0} step="any" value={l.quantity}
                      onChange={(e) => setLines((ls) => ls.map((x) => x.key === l.key ? { ...x, quantity: Number(e.target.value) } : x))} /></td>
                    <td><input style={inputStyle} type="number" min={0} step="any" value={l.unitPrice}
                      onChange={(e) => setLines((ls) => ls.map((x) => x.key === l.key ? { ...x, unitPrice: Number(e.target.value) } : x))} /></td>
                    <td className="num cell-strong">{amount(l.quantity * l.unitPrice)}</td>
                    <td><button className="icon-btn" disabled={lines.length === 1}
                      onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))} aria-label="Supprimer"><Trash2 size={14} /></button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <button className="btn btn-secondary btn-sm" onClick={() => setLines((ls) => [...ls, { key: nextKey, itemId: "", quantity: 1, unitPrice: 0 }])}>
            <Plus size={14} /> Ajouter une ligne
          </button>
          <div className="totals-box">
            <div className="grand"><span>Total HT</span><b className="num">{amount(total)} FCFA</b></div>
          </div>
          {error && <p className="form-error">{error}</p>}
        </div>
        <footer className="modal-foot">
          <button className="btn btn-secondary" onClick={onClose}>Annuler</button>
          <button className="btn btn-primary" onClick={submit} disabled={pending}>{pending ? <><Spinner size={13} /> Création…</> : "Créer la commande"}</button>
        </footer>
      </div>
    </div>
  );
}

export function AchatsClient(props: {
  orders: Order[];
  invoices: SupplierInvoice[];
  suppliers: { id: string; name: string; code: string }[];
  items: { id: string; name: string; purchasePrice: number }[];
  agencies: { id: string; name: string; code: string }[];
  defaultAgencyId: string;
  canChooseAgency: boolean;
  canCreate: boolean;
  canEdit: boolean;
  canValidate: boolean;
}) {
  const [tab, setTab] = useState<"orders" | "invoices">("orders");
  const [showForm, setShowForm] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [payFor, setPayFor] = useState<SupplierInvoice | null>(null);
  const [payAmount, setPayAmount] = useState(0);
  const [payMethod, setPayMethod] = useState<"cash" | "bank" | "mobile_money" | "check">("bank");
  const [returnOrder, setReturnOrder] = useState<Order | null>(null);
  const [returnQty, setReturnQty] = useState<Record<string, number>>({});
  const [returnReason, setReturnReason] = useState("");
  const [, startTransition] = useTransition();

  const agencyName = useMemo(() => new Map(props.agencies.map((a) => [a.id, a.name])), [props.agencies]);

  function run(id: string, action: (id: string) => Promise<{ ok: boolean; error?: string }>) {
    setError(null);
    setPendingId(id);
    startTransition(async () => {
      const res = await action(id);
      setPendingId(null);
      if (!res.ok) setError(res.error ?? "Erreur.");
    });
  }

  function submitPayment() {
    if (!payFor) return;
    setError(null);
    setNotice(null);
    startTransition(async () => {
      const res = await paySupplierInvoiceAction({
        invoiceId: payFor.id, method: payMethod, amount: payAmount,
      });
      setPendingId(null);
      if (res.ok) {
        setNotice(res.pending ? "Paiement soumis à validation." : "Paiement enregistré.");
        setPayFor(null);
        setPayAmount(0);
      } else setError(res.error ?? "Erreur.");
    });
  }

  function openReturnModal(order: Order) {
    setError(null);
    setNotice(null);
    setReturnOrder(order);
    const initial: Record<string, number> = {};
    for (const l of order.lines) initial[l.id] = 0;
    setReturnQty(initial);
    setReturnReason("");
  }

  function submitReturn() {
    if (!returnOrder) return;
    const lines = returnOrder.lines
      .map((l) => ({ lineId: l.id, quantity: Number(returnQty[l.id] ?? 0) }))
      .filter((l) => l.quantity > 0);
    if (!lines.length) {
      setError("Indiquez au moins une quantité à retourner.");
      return;
    }
    setError(null);
    setPendingId(returnOrder.id);
    startTransition(async () => {
      const res = await returnPurchaseOrderAction({
        orderId: returnOrder.id,
        lines,
        reason: returnReason.trim() || undefined,
      });
      setPendingId(null);
      if (res.ok) {
        setNotice(`Retour fournisseur ${res.reference ?? ""} enregistré (stock & comptabilité mis à jour).`);
        setReturnOrder(null);
      } else {
        setError(res.error ?? "Erreur lors du retour.");
      }
    });
  }

  const totalOrders = props.orders.reduce((s, o) => s + o.total, 0);
  const totalDebt = props.invoices.reduce((s, i) => s + (i.total - i.paid), 0);

  return (
    <ModulePage moduleKey="achats">
      {notice && (
        <p style={{ marginBottom: 12, padding: "10px 14px", borderRadius: 10, background: "var(--green-soft, #ecfdf5)", color: "var(--green)", fontSize: 13 }}>
          {notice}
        </p>
      )}
      {error && <p className="form-error" style={{ marginBottom: 12 }}>{error}</p>}

      <section className="grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", marginBottom: 4 }}>
        <article className="card" style={{ padding: 16 }}>
          <small style={{ color: "var(--muted)" }}>Commandes fournisseurs</small>
          <b className="num" style={{ fontSize: 22, display: "block" }}>{props.orders.length}</b>
        </article>
        <article className="card" style={{ padding: 16 }}>
          <small style={{ color: "var(--muted)" }}>Montant total HT</small>
          <b className="num" style={{ fontSize: 22, display: "block" }}>{amount(totalOrders)}</b>
        </article>
        <article className="card" style={{ padding: 16 }}>
          <small style={{ color: "var(--muted)" }}>Dettes fournisseurs</small>
          <b className="num" style={{ fontSize: 22, display: "block", color: "var(--red)" }}>{amount(totalDebt)}</b>
        </article>
      </section>

      <section className="card">
        <header className="card-head">
          <div>
            <h2>Achats</h2>
            <p>Commande → envoi fournisseur → réception (stock IN) → facture (401) → paiement.</p>
          </div>
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <nav className="seg" aria-label="Types d'achats">
              <button className={tab === "orders" ? "is-active" : undefined} aria-pressed={tab === "orders"} onClick={() => setTab("orders")}>Commandes</button>
              <button className={tab === "invoices" ? "is-active" : undefined} aria-pressed={tab === "invoices"} onClick={() => setTab("invoices")}>Factures</button>
            </nav>
            {props.canCreate && tab === "orders" && (
              <button className="btn btn-primary btn-sm" onClick={() => setShowForm(true)}><Plus size={14} /> Nouvelle commande</button>
            )}
          </div>
        </header>

        {tab === "orders" && (
          <div className="table-wrap" style={{ marginTop: 8 }}>
            <table className="tbl">
              <thead><tr><th>Référence</th><th>Fournisseur</th><th>Livraison</th><th className="num">Total HT</th><th>Statut</th><th>Agence</th><th /></tr></thead>
              <tbody>
                {props.orders.map((o) => (
                  <tr key={o.id}>
                    <td className="cell-strong num">{o.reference}</td>
                    <td className="cell-strong">{o.supplier}</td>
                    <td className="cell-muted">{o.expected}</td>
                    <td className="num cell-strong">{amount(o.total)}</td>
                    <td><span className={`pill ${ORDER_PILL[o.status] ?? "gray"}`}><i />{ORDER_LABEL[o.status] ?? o.status}</span></td>
                    <td className="cell-muted">{agencyName.get(o.agencyId) ?? "—"}</td>
                    <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                      <a
                        className="icon-btn"
                        href={`/api/achats/${o.id}/pdf?kind=order`}
                        download
                        title={`Télécharger ${o.reference}.pdf`}
                        aria-label={`Télécharger le PDF ${o.reference}`}
                        style={{ display: "inline-grid", marginRight: 6, verticalAlign: "middle", color: "var(--accent-strong)" }}
                      >
                        <FileDown size={14} />
                      </a>
                      {o.status === "DRAFT" && props.canValidate && (
                        <button className="btn btn-secondary btn-sm" disabled={pendingId === o.id}
                          onClick={() => run(o.id, orderPurchaseOrderAction)}>
                          {pendingId === o.id ? <Spinner size={13} /> : <Send size={13} />} {pendingId === o.id ? "…" : "Envoyer"}
                        </button>
                      )}
                      {(o.status === "ORDERED" || o.status === "PARTIALLY_RECEIVED") && props.canValidate && (
                        <button className="btn btn-secondary btn-sm" disabled={pendingId === o.id}
                          onClick={() => run(o.id, receivePurchaseOrderAction)}>
                          {pendingId === o.id ? <Spinner size={13} /> : <PackageCheck size={13} />} {pendingId === o.id ? "…" : "Réceptionner"}
                        </button>
                      )}
                      {(o.status === "RECEIVED" || o.status === "PARTIALLY_RECEIVED") && props.canCreate && (
                        <button className="btn btn-secondary btn-sm" style={{ marginLeft: 4 }} disabled={pendingId === o.id}
                          onClick={() => run(o.id, async (id) => {
                            const order = props.orders.find((x) => x.id === id);
                            if (!order) return { ok: false, error: "Commande introuvable." };
                            return createSupplierInvoiceAction({ supplierId: order.supplierId, orderId: id });
                          })}>
                          {pendingId === o.id ? <Spinner size={13} /> : <CheckCircle2 size={13} />} Facturer
                        </button>
                      )}
                      {(o.status === "PARTIALLY_RECEIVED" || o.status === "RECEIVED" || o.status === "INVOICED") &&
                        (props.canEdit || props.canValidate) &&
                        o.lines.some((l) => l.received > 0) && (
                          <button
                            className="btn btn-secondary btn-sm"
                            style={{ marginLeft: 4 }}
                            disabled={pendingId === o.id}
                            onClick={() => openReturnModal(o)}
                            title="Retourner des articles au fournisseur"
                          >
                            <RotateCcw size={13} /> Retour
                          </button>
                        )}
                    </td>
                  </tr>
                ))}
                {props.orders.length === 0 && (
                  <tr><td colSpan={7} style={{ textAlign: "center", padding: 28, color: "var(--muted)" }}>Aucune commande fournisseur.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        )}

        {tab === "invoices" && (
          <div className="table-wrap" style={{ marginTop: 8 }}>
            <table className="tbl">
              <thead><tr><th>Référence</th><th>Fournisseur</th><th>Date</th><th>Échéance</th><th className="num">Total TTC</th><th className="num">Payé</th><th>Statut</th><th /></tr></thead>
              <tbody>
                {props.invoices.map((i) => (
                  <tr key={i.id}>
                    <td className="cell-strong num">{i.reference}</td>
                    <td className="cell-strong">{i.supplier}</td>
                    <td className="cell-muted">{i.date}</td>
                    <td className="cell-muted">{i.dueDate}</td>
                    <td className="num cell-strong">{amount(i.total)}</td>
                    <td className="num">{amount(i.paid)}</td>
                    <td><span className={`pill ${INV_PILL[i.status] ?? "gray"}`}><i />{INV_LABEL[i.status] ?? i.status}</span></td>
                    <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                      <a
                        className="icon-btn"
                        href={`/api/achats/${i.id}/pdf?kind=invoice`}
                        download
                        title={`Télécharger ${i.reference}.pdf`}
                        aria-label={`Télécharger le PDF ${i.reference}`}
                        style={{ display: "inline-grid", marginRight: 6, verticalAlign: "middle", color: "var(--accent-strong)" }}
                      >
                        <FileDown size={14} />
                      </a>
                      {i.status !== "PAID" && props.canCreate && (
                        <button className="btn btn-secondary btn-sm" onClick={() => { setPayFor(i); setPayAmount(i.total - i.paid); }}>
                          Payer
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
                {props.invoices.length === 0 && (
                  <tr><td colSpan={8} style={{ textAlign: "center", padding: 28, color: "var(--muted)" }}>Aucune facture fournisseur — facturez une commande réceptionnée.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {showForm && (
        <OrderForm suppliers={props.suppliers} items={props.items} agencies={props.agencies}
          defaultAgencyId={props.defaultAgencyId} canChooseAgency={props.canChooseAgency} onClose={() => setShowForm(false)} />
      )}

      {payFor && (
        <div className="modal-backdrop" onClick={() => setPayFor(null)}>
          <div className="modal-card" style={{ maxWidth: 420 }} onClick={(e) => e.stopPropagation()}>
            <header className="modal-head">
              <div><h3>Paiement fournisseur</h3><p>{payFor.reference} — {payFor.supplier}</p></div>
              <button className="icon-btn" onClick={() => setPayFor(null)} aria-label="Fermer"><X size={16} /></button>
            </header>
            <div className="modal-body">
              <div className="form-grid-2">
                <label className="field"><span>Montant (FCFA)</span>
                  <input style={inputStyle} type="number" min={0} step="any" value={payAmount} onChange={(e) => setPayAmount(Number(e.target.value))} />
                </label>
                <label className="field"><span>Moyen</span>
                  <select style={inputStyle} value={payMethod} onChange={(e) => setPayMethod(e.target.value as typeof payMethod)}>
                    <option value="bank">Banque</option>
                    <option value="cash">Espèces</option>
                    <option value="mobile_money">Mobile Money</option>
                    <option value="check">Chèque</option>
                  </select>
                </label>
              </div>
            </div>
            <footer className="modal-foot">
              <button className="btn btn-secondary" onClick={() => setPayFor(null)}>Annuler</button>
              <button className="btn btn-primary" onClick={submitPayment} disabled={pendingId === payFor.id || !(payAmount > 0)}>
                {pendingId === payFor.id ? <><Spinner size={13} /> Paiement…</> : "Enregistrer le paiement"}
              </button>
            </footer>
          </div>
        </div>
      )}

      {returnOrder && (
        <div className="modal-backdrop" onClick={() => setReturnOrder(null)}>
          <div className="modal-card" style={{ maxWidth: 620 }} onClick={(e) => e.stopPropagation()}>
            <header className="modal-head">
              <div>
                <h3>Retour fournisseur — {returnOrder.reference}</h3>
                <p>{returnOrder.supplier} · Les quantités retournées sortent du stock et créditent le compte fournisseur.</p>
              </div>
              <button className="icon-btn" onClick={() => setReturnOrder(null)} aria-label="Fermer"><X size={16} /></button>
            </header>
            <div className="modal-body">
              <div className="table-wrap">
                <table className="tbl">
                  <thead>
                    <tr>
                      <th>Article</th>
                      <th className="num" style={{ width: 90 }}>Reçu</th>
                      <th className="num" style={{ width: 110 }}>Qté retour</th>
                      <th className="num" style={{ width: 110 }}>P.U. HT</th>
                    </tr>
                  </thead>
                  <tbody>
                    {returnOrder.lines.filter((l) => l.received > 0).map((l) => (
                      <tr key={l.id}>
                        <td className="cell-strong">{l.item}</td>
                        <td className="num cell-muted">{l.received}</td>
                        <td>
                          <input
                            style={inputStyle}
                            type="number"
                            min={0}
                            max={l.received}
                            step="any"
                            value={returnQty[l.id] ?? 0}
                            onChange={(e) => {
                              const q = Math.max(0, Math.min(l.received, Number(e.target.value) || 0));
                              setReturnQty((prev) => ({ ...prev, [l.id]: q }));
                            }}
                          />
                        </td>
                        <td className="num">{amount(l.unitPrice)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <label className="field" style={{ marginTop: 12 }}>
                <span>Motif du retour (optionnel)</span>
                <input
                  style={inputStyle}
                  value={returnReason}
                  onChange={(e) => setReturnReason(e.target.value)}
                  placeholder="Marchandise défectueuse, non conforme, surplus…"
                />
              </label>
            </div>
            <footer className="modal-foot">
              <button className="btn btn-secondary" onClick={() => setReturnOrder(null)}>Annuler</button>
              <button className="btn btn-primary" onClick={submitReturn} disabled={pendingId === returnOrder.id}>
                {pendingId === returnOrder.id ? <><Spinner size={13} /> Validation…</> : "Valider le retour"}
              </button>
            </footer>
          </div>
        </div>
      )}
    </ModulePage>
  );
}
