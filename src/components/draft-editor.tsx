"use client";

import { confirmBelowCost } from "@/lib/below-cost-confirm";
import { askConfirm, tell } from "@/lib/dialogs";
import { useEffect, useState, useTransition, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Plus, Save, Trash2 } from "lucide-react";
import type { DraftForm, DraftKind, DraftLine } from "@/lib/draft-edit";
import { amount } from "@/lib/format";
import { Popup } from "./popup";
import { Spinner } from "./spinner";
import { fieldInput } from "./window";
import { cancelDocumentAction, loadDraftAction, saveDraftAction } from "./draft-actions";
import { ComboSelect } from "@/components/combo-select";

const num = (s: string) => Number(s.replace(",", ".")) || 0;

/** Pop-up de modification d'un brouillon : en-tête et lignes. */
export function DraftEditor({ kind, id, onClose }: { kind: DraftKind; id: string; onClose: () => void }) {
  const router = useRouter();
  const [form, setForm] = useState<DraftForm | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const sales = kind === "sales";

  useEffect(() => {
    let live = true;
    loadDraftAction(kind, id)
      .then((res) => { if (!live) return; if (res.ok) setForm(res.form); else setError(res.message); })
      .catch(() => { if (live) setError("Chargement impossible."); });
    return () => { live = false; };
  }, [kind, id]);

  const patch = (p: Partial<DraftForm>) => setForm((f) => (f ? { ...f, ...p } : f));
  const setLine = (n: number, p: Partial<DraftLine>) => setForm((f) => (f ? { ...f, lines: f.lines.map((l, i) => (i === n ? { ...l, ...p } : l)) } : f));

  function pick(n: number, itemId: string) {
    const item = form?.items.find((i) => i.id === itemId);
    setLine(n, item ? { itemId, description: item.name, unitPrice: String(item.price), taxRate: sales ? item.taxRate : null } : { itemId: "" });
  }

  const ht = form ? form.lines.reduce((s, l) => s + num(l.quantity) * num(l.unitPrice) * (1 - num(l.discount) / 100), 0) : 0;
  const tax = form && sales ? form.lines.reduce((s, l) => {
    const rate = form.items.find((i) => i.id === l.itemId)?.taxRate ?? l.taxRate ?? 0;
    return s + (num(l.quantity) * num(l.unitPrice) * (1 - num(l.discount) / 100) * rate) / 100;
  }, 0) : 0;
  const discount = form ? num(form.discount) : 0;
  const taxWithCentimes = tax * (1 + (form?.centimesRate ?? 0) / 100);
  const total = sales && ht > 0 ? (ht - discount) * (1 + taxWithCentimes / ht) : ht;

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!form) return;
    setError(null);
    startTransition(async () => {
      const lines = form.lines.map((l) => ({ itemId: l.itemId, quantity: num(l.quantity), unitPrice: num(l.unitPrice), discount: num(l.discount) }));
      if (!(await confirmBelowCost(sales ? { lines, discount: num(form.discount) } : { purchases: lines }))) return;
      const res = await saveDraftAction(kind, id, { partyId: form.partyId, date: form.date, dueDate: form.dueDate, discount: form.discount, lines: form.lines });
      if (!res.ok) return setError(res.message);
      router.refresh();
      onClose();
      tell(res.message);
    });
  }

  async function cancel() {
    if (!form || !await askConfirm(`Annuler « ${form.title} » ? Le stock et la comptabilité seront contre-passés.`)) return;
    setError(null);
    startTransition(async () => {
      const res = await cancelDocumentAction(id);
      if (!res.ok) return setError(res.message);
      router.refresh();
      onClose();
      tell(res.message);
    });
  }

  return (
    <Popup wide label={form?.title ?? "Modifier"} onClose={onClose}>
      <form className="card win-form" onSubmit={submit}>
        <header className="card-head"><div><h2>{form?.title ?? "Modifier"}</h2><p>{form?.warning ?? "Brouillon : tout reste modifiable jusqu'à la validation."}</p></div></header>
        <div className="card-body">
          {error && <p role="alert" style={{ color: "var(--red)", margin: "0 0 8px", fontSize: 13 }}>{error}</p>}
          {!form && !error && <p className="cell-muted"><Spinner size={13} /> Chargement…</p>}
          {form && (
            <>
              <div className="form-grid-2">
                <label className="field"><span>{form.partyLabel}</span>
                  <select style={fieldInput} value={form.partyId} disabled={!!form.partyLocked} onChange={(e) => patch({ partyId: e.target.value })}>
                    {form.parties.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
                  </select>
                </label>
                <label className="field"><span>Date</span><input style={fieldInput} type="date" required value={form.date} onChange={(e) => patch({ date: e.target.value })} /></label>
                <label className="field"><span>{sales ? "Échéance" : "Livraison prévue"}</span><input style={fieldInput} type="date" value={form.dueDate} onChange={(e) => patch({ dueDate: e.target.value })} /></label>
                {sales && <label className="field"><span>Remise globale HT (FCFA)</span><input style={fieldInput} type="number" min={0} step="any" value={form.discount} onChange={(e) => patch({ discount: e.target.value })} /></label>}
              </div>
              {form.partyLocked && <p className="cell-muted" style={{ fontSize: 12 }}>{form.partyLocked}</p>}
              <div className="table-wrap">
                <table className="tbl tbl-lines">
                  <thead><tr><th>Article</th><th className="num">Quantité</th><th className="num">Prix unitaire HT</th>{sales && <th className="num">Remise %</th>}<th /></tr></thead>
                  <tbody>
                    {form.lines.map((l, n) => (
                      <tr key={n}>
                        <td>
                          <ComboSelect aria-label="Article" style={{ ...fieldInput, width: "100%", minWidth: 180 }} value={l.itemId} onChange={(e) => pick(n, e.target.value)}>
                            <option value="">{sales && l.description ? l.description : "— Choisir —"}</option>
                            {form.items.map((i) => <option key={i.id} value={i.id}>{i.label}</option>)}
                          </ComboSelect>
                        </td>
                        <td><input aria-label="Quantité" style={{ ...fieldInput, textAlign: "right" }} type="number" min={0} step="any" required value={l.quantity} onChange={(e) => setLine(n, { quantity: e.target.value })} /></td>
                        <td><input aria-label="Prix unitaire" style={{ ...fieldInput, textAlign: "right" }} type="number" min={0} step="any" required value={l.unitPrice} onChange={(e) => setLine(n, { unitPrice: e.target.value })} /></td>
                        {sales && <td><input aria-label="Remise" style={{ ...fieldInput, textAlign: "right" }} type="number" min={0} max={100} step="any" value={l.discount} onChange={(e) => setLine(n, { discount: e.target.value })} /></td>}
                        <td><button type="button" className="icon-btn" aria-label="Retirer la ligne" disabled={form.lines.length === 1} onClick={() => patch({ lines: form.lines.filter((_, i) => i !== n) })}><Trash2 size={14} /></button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap", marginTop: 8 }}>
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => patch({ lines: [...form.lines, { itemId: "", description: "", quantity: "1", unitPrice: "0", discount: "0", taxRate: null }] })}><Plus size={13} /> Ajouter une ligne</button>
                <b className="num">{sales ? "Total TTC" : "Total HT"} : {amount(Math.round(total))} FCFA</b>
              </div>
            </>
          )}
        </div>
        <footer className="win-form-foot">
          {form?.canCancel && (
            <button type="button" className="btn btn-secondary" style={{ color: "var(--red)", marginRight: "auto" }} disabled={pending} onClick={cancel}>
              <Trash2 size={14} /> Annuler la pièce
            </button>
          )}
          <button type="button" className="btn btn-secondary" onClick={onClose}>Fermer</button>
          {form && <button type="submit" className="btn btn-primary" disabled={pending}>{pending ? <Spinner size={13} /> : <Save size={14} />} Enregistrer</button>}
        </footer>
      </form>
    </Popup>
  );
}
