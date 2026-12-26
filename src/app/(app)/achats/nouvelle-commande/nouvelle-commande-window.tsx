"use client";

import { confirmBelowCost } from "@/lib/below-cost-confirm";
import { useMemo, useState, useTransition, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Plus, ShoppingCart, Trash2, Truck, Warehouse } from "lucide-react";
import { CashFlowVisual } from "@/components/cash-flow-visual";
import { Window, Flash, fieldInput } from "@/components/window";
import { Spinner } from "@/components/spinner";
import { amount } from "@/lib/format";
import { createPurchaseOrderAction } from "../actions";
import { InvoiceCreated, type CreatedInvoice } from "../invoice-created";
import { ORDER_LABEL, ORDER_PILL, type Order } from "../types";
import { DraftEditor } from "@/components/draft-editor";
import { rowEdit } from "@/components/popup";
import { ComboSelect } from "@/components/combo-select";

type Line = { key: number; itemId: string; quantity: string; unitPrice: string };
const newLine = (key: number): Line => ({ key, itemId: "", quantity: "1", unitPrice: "0" });

export function NouvelleCommandeWindow(props: {
  suppliers: { id: string; name: string; code: string }[];
  items: { id: string; name: string; purchasePrice: number }[];
  agencies: { id: string; name: string; code: string }[];
  defaultAgencyId: string;
  canChooseAgency: boolean;
  recent: Order[];
}) {
  const router = useRouter();
  const [draftId, setDraftId] = useState<string | null>(null);
  const [supplierId, setSupplierId] = useState("");
  const [agencyId, setAgencyId] = useState(props.defaultAgencyId);
  const [expectedAt, setExpectedAt] = useState("");
  const [lines, setLines] = useState<Line[]>([newLine(1)]);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<CreatedInvoice | null>(null);
  const [pending, startTransition] = useTransition();
  const nextKey = useMemo(() => Math.max(0, ...lines.map((l) => l.key)) + 1, [lines]);
  const total = lines.reduce((s, l) => s + (Number(l.quantity) || 0) * (Number(l.unitPrice) || 0), 0);
  const upd = (key: number, patch: Partial<Line>) => setLines((ls) => ls.map((x) => (x.key === key ? { ...x, ...patch } : x)));

  function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setCreated(null);
    const payload = lines.filter((l) => l.itemId && Number(l.quantity) > 0)
      .map((l) => ({ itemId: l.itemId, quantity: Number(l.quantity), unitPrice: Number(l.unitPrice) || 0 }));
    if (!supplierId) return setError("Choisissez un fournisseur.");
    if (!payload.length) return setError("Ajoutez au moins un article avec une quantité.");
    startTransition(async () => {
      if (!(await confirmBelowCost({ purchases: payload }))) return;
      const res = await createPurchaseOrderAction({ supplierId, agencyId, expectedAt: expectedAt || undefined, lines: payload });
      if (!res.ok) return setError(res.error ?? "Erreur.");
      if (res.invoiceId) setCreated({ id: res.invoiceId, reference: res.reference ?? "" });
      else if (res.warning) setError(res.warning);
      else setNotice(`Commande ${res.reference ?? ""} enregistrée${res.pending ? " — soumise au circuit de validation" : ""}. La facture se génère depuis « Commandes fournisseurs ».`);
      setLines([newLine(1)]);
      setExpectedAt("");
      router.refresh();
    });
  }

  if (!props.suppliers.length) {
    return (
      <Window domain="achats" eyebrow="Achats" title="Nouvelle commande fournisseur" icon={ShoppingCart}>
        <section className="card" style={{ padding: 28, textAlign: "center", color: "var(--muted)" }}>
          Aucun fournisseur actif. <Link href="/fournisseurs" style={{ color: "var(--accent-strong)" }}>Créez d&apos;abord un fournisseur</Link>.
        </section>
      </Window>
    );
  }

  return (
    <Window domain="achats" eyebrow="Achats" title="Nouvelle commande fournisseur" subtitle="Saisie d'un bon de commande — les articles entrent en stock et la facture fournisseur est générée aussitôt." icon={ShoppingCart}>
      {draftId && <DraftEditor kind="purchase" id={draftId} onClose={() => setDraftId(null)} />}
      <Flash notice={notice} error={error} />
      <InvoiceCreated invoice={created} showLink />
      <div className="win-split wide-form">
        <form className="card win-form" onSubmit={submit}>
          <header className="card-head"><div><h2>Bon de commande</h2><p>Le prix d&apos;achat de l&apos;article est proposé automatiquement.</p></div></header>
          <div className="card-body">
            <CashFlowVisual
              from={{ icon: Truck, label: "Fournisseur", name: props.suppliers.find((s) => s.id === supplierId)?.name ?? "À choisir" }}
              to={{ icon: Warehouse, label: "Livraison", name: props.agencies.find((a) => a.id === agencyId)?.name ?? "Agence" }}
              value={total}
            />
            <div className="form-grid-2">
              <label className="field"><span>Fournisseur *</span>
                <select style={fieldInput} value={supplierId} onChange={(e) => setSupplierId(e.target.value)} autoFocus>
                  <option value="">— Choisir un fournisseur —</option>
                  {props.suppliers.map((s) => <option key={s.id} value={s.id}>{s.code} — {s.name}</option>)}
                </select>
              </label>
              <label className="field"><span>Livraison attendue</span>
                <input style={fieldInput} type="date" value={expectedAt} onChange={(e) => setExpectedAt(e.target.value)} />
              </label>
              {props.canChooseAgency && props.agencies.length > 1 && (
                <label className="field"><span>Agence de livraison</span>
                  <select style={fieldInput} value={agencyId} onChange={(e) => setAgencyId(e.target.value)}>
                    {props.agencies.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                  </select>
                </label>
              )}
            </div>
            <div className="table-wrap">
              <table className="tbl tbl-lines">
                <thead><tr><th>Article</th><th className="num" style={{ width: 90 }}>Qté</th><th className="num" style={{ width: 120 }}>P.U. HT</th><th className="num" style={{ width: 110 }}>Total HT</th><th style={{ width: 36 }} /></tr></thead>
                <tbody>
                  {lines.map((l) => (
                    <tr key={l.key}>
                      <td>
                        <ComboSelect style={fieldInput} value={l.itemId} onChange={(e) => {
                          const item = props.items.find((i) => i.id === e.target.value);
                          upd(l.key, { itemId: e.target.value, unitPrice: item ? String(item.purchasePrice) : l.unitPrice });
                        }}>
                          <option value="">— Article —</option>
                          {props.items.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
                        </ComboSelect>
                      </td>
                      <td><input style={fieldInput} type="number" min={0} step="any" value={l.quantity} onChange={(e) => upd(l.key, { quantity: e.target.value })} /></td>
                      <td><input style={fieldInput} type="number" min={0} step="any" value={l.unitPrice} onChange={(e) => upd(l.key, { unitPrice: e.target.value })} /></td>
                      <td className="num cell-strong">{amount((Number(l.quantity) || 0) * (Number(l.unitPrice) || 0))}</td>
                      <td><button type="button" className="icon-btn" disabled={lines.length === 1} aria-label="Supprimer la ligne"
                        onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}><Trash2 size={14} /></button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div><button type="button" className="btn btn-secondary btn-sm" onClick={() => setLines((ls) => [...ls, newLine(nextKey)])}><Plus size={14} /> Ajouter un article</button></div>
            <div className="totals-box"><div className="grand"><span>Total HT</span><b className="num">{amount(total)} FCFA</b></div></div>
          </div>
          <footer className="win-form-foot">
            <button type="submit" className="btn btn-primary" disabled={pending}>
              {pending ? <><Spinner size={13} /> Création…</> : <><Plus size={14} /> Créer la commande et la facture</>}
            </button>
          </footer>
        </form>

        <section className="card">
          <header className="card-head">
            <div><h2>Dernières commandes</h2><p>Le suivi complet est dans « Commandes fournisseurs ».</p></div>
            <Link className="btn btn-secondary btn-sm" href="/achats">Suivi</Link>
          </header>
          <div className="table-wrap">
            <table className="tbl">
              <thead><tr><th>Référence</th><th>Fournisseur</th><th className="num">Total HT</th><th>Statut</th></tr></thead>
              <tbody>
                {props.recent.map((o) => (
                  <tr key={o.id} {...rowEdit(o.status === "DRAFT" && (() => setDraftId(o.id)))}>
                    <td className="cell-strong num">{o.reference}</td>
                    <td>{o.supplier}</td>
                    <td className="num">{amount(o.total)}</td>
                    <td><span className={`pill ${ORDER_PILL[o.status] ?? "gray"}`}><i />{ORDER_LABEL[o.status] ?? o.status}</span></td>
                  </tr>
                ))}
                {props.recent.length === 0 && <tr><td colSpan={4} style={{ textAlign: "center", padding: 24, color: "var(--muted)" }}>Aucune commande.</td></tr>}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </Window>
  );
}
