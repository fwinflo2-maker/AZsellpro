"use client";

import { useMemo, useState, useTransition, type CSSProperties } from "react";
import { useRouter } from "next/navigation";
import { Plus, Trash2, X } from "lucide-react";
import { createSalesDocAction } from "./actions";
import { amount } from "@/lib/format";
import { Spinner } from "@/components/spinner";

interface ItemOption { id: string; name: string; sku: string; salePrice: number; stock?: number }
interface CustomerOption { id: string; name: string; code: string }
interface AgencyOption { id: string; name: string; code: string }

interface Line {
  key: number;
  itemId: string;
  description: string;
  quantity: number;
  unitPrice: number;
  discount: number;
}

const DOC_LABEL: Record<string, string> = {
  QUOTE: "devis / facture proforma",
  ORDER: "commande",
  DELIVERY: "bon de livraison",
  INVOICE: "facture",
};

export function InvoiceForm({
  docType,
  customers,
  items,
  agencies,
  defaultAgencyId,
  canChooseAgency,
  vatRate = 18,
  onClose,
}: {
  docType: string;
  customers: CustomerOption[];
  items: ItemOption[];
  agencies: AgencyOption[];
  defaultAgencyId: string;
  canChooseAgency: boolean;
  vatRate?: number;
  onClose: () => void;
}) {
  const [customerId, setCustomerId] = useState(customers[0]?.id ?? "");
  const [agencyId, setAgencyId] = useState(defaultAgencyId);
  const [lines, setLines] = useState<Line[]>([{ key: 1, itemId: "", description: "", quantity: 1, unitPrice: 0, discount: 0 }]);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const router = useRouter();
  const nextKey = useMemo(() => Math.max(0, ...lines.map((l) => l.key)) + 1, [lines]);

  const totals = useMemo(() => {
    let ht = 0;
    let tax = 0;
    for (const l of lines) {
      const base = l.quantity * l.unitPrice * (1 - (l.discount || 0) / 100);
      ht += base;
      tax += (base * vatRate) / 100;
    }
    return { ht, tax, total: ht + tax };
  }, [lines, vatRate]);

  function updateLine(key: number, patch: Partial<Line>) {
    setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  }

  function pickItem(key: number, itemId: string) {
    const item = items.find((i) => i.id === itemId);
    updateLine(key, {
      itemId,
      description: item?.name ?? "",
      unitPrice: item?.salePrice ?? 0,
    });
  }

  function submit() {
    setError(null);
    const payload = lines
      .filter((l) => l.description.trim() && l.quantity > 0)
      .map((l) => ({
        itemId: l.itemId || null,
        description: l.description.trim(),
        quantity: l.quantity,
        unitPrice: l.unitPrice,
        discount: l.discount || 0,
      }));
    if (!customerId) return setError("Sélectionnez un client.");
    if (!payload.length) return setError("Ajoutez au moins une ligne valide.");
    startTransition(async () => {
      const res = await createSalesDocAction({ type: docType as "QUOTE" | "ORDER" | "DELIVERY" | "INVOICE", customerId, agencyId, lines: payload });
      if (res.ok) {
        if (res.documentId) {
          router.push(`/documents/${res.documentId}`);
        } else {
          onClose();
        }
      } else {
        setError(res.error ?? "Erreur inconnue.");
      }
    });
  }

  const inputStyle: CSSProperties = {
    width: "100%", padding: "8px 10px", borderRadius: 8, border: "1px solid var(--line)",
    background: "var(--surface)", font: "inherit", fontSize: 13, color: "var(--ink)",
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <header className="modal-head">
          <div>
            <h3>Nouveau {DOC_LABEL[docType] ?? "document"}</h3>
            <p>Brouillon — la validation déclenche les contrôles (stock, crédit, comptabilité pour la facture).</p>
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="Fermer"><X size={16} /></button>
        </header>

        <div className="modal-body">
          <div className="form-grid-2">
            <label className="field">
              <span>Client</span>
              <select style={inputStyle} value={customerId} onChange={(e) => setCustomerId(e.target.value)}>
                {customers.map((c) => <option key={c.id} value={c.id}>{c.code} — {c.name}</option>)}
              </select>
            </label>
            {canChooseAgency && (
              <label className="field">
                <span>Agence de facturation</span>
                <select style={inputStyle} value={agencyId} onChange={(e) => setAgencyId(e.target.value)}>
                  {agencies.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                </select>
              </label>
            )}
          </div>

          <div className="table-wrap">
            <table className="tbl">
              <thead>
                <tr>
                  <th style={{ width: "34%" }}>Article / désignation</th>
                  <th className="num" style={{ width: 90 }}>Qté</th>
                  <th className="num" style={{ width: 120 }}>P.U. HT</th>
                  <th className="num" style={{ width: 90 }}>Rem. %</th>
                  <th className="num" style={{ width: 110 }}>Total TTC</th>
                  <th style={{ width: 36 }} />
                </tr>
              </thead>
              <tbody>
                {lines.map((l) => {
                  const lineHt = l.quantity * l.unitPrice * (1 - (l.discount || 0) / 100);
                  return (
                    <tr key={l.key}>
                      <td>
                        <select style={inputStyle} value={l.itemId} onChange={(e) => pickItem(l.key, e.target.value)}>
                          <option value="">— Article du catalogue —</option>
                          {items.map((i) => <option key={i.id} value={i.id}>{i.sku} · {i.name}</option>)}
                        </select>
                        <input style={{ ...inputStyle, marginTop: 6 }} placeholder="Désignation libre…"
                          value={l.description} onChange={(e) => updateLine(l.key, { description: e.target.value })} />
                      </td>
                      <td><input style={inputStyle} type="number" min={0} step="any" value={l.quantity}
                        onChange={(e) => updateLine(l.key, { quantity: Number(e.target.value) })} /></td>
                      <td><input style={inputStyle} type="number" min={0} step="any" value={l.unitPrice}
                        onChange={(e) => updateLine(l.key, { unitPrice: Number(e.target.value) })} /></td>
                      <td><input style={inputStyle} type="number" min={0} max={100} step="any" value={l.discount}
                        onChange={(e) => updateLine(l.key, { discount: Number(e.target.value) })} /></td>
                      <td className="num cell-strong">{amount(lineHt * (1 + vatRate / 100))}</td>
                      <td>
                        <button className="icon-btn" disabled={lines.length === 1}
                          onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))} aria-label="Supprimer la ligne">
                          <Trash2 size={14} />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <button className="btn btn-secondary btn-sm" onClick={() => setLines((ls) => [...ls, { key: nextKey, itemId: "", description: "", quantity: 1, unitPrice: 0, discount: 0 }])}>
            <Plus size={14} /> Ajouter une ligne
          </button>

          <div className="totals-box">
            <div><span>Total HT</span><b className="num">{amount(totals.ht)} FCFA</b></div>
            <div><span>TVA {vatRate} %</span><b className="num">{amount(totals.tax)} FCFA</b></div>
            <div className="grand"><span>Total TTC</span><b className="num">{amount(totals.total)} FCFA</b></div>
          </div>

          {error && <p className="form-error">{error}</p>}
        </div>

        <footer className="modal-foot">
          <button className="btn btn-secondary" onClick={onClose}>Annuler</button>
          <button className="btn btn-primary" onClick={submit} disabled={pending}>
            {pending ? <><Spinner size={13} /> Création…</> : `Créer le ${DOC_LABEL[docType] ?? "document"}`}
          </button>
        </footer>
      </div>
    </div>
  );
}
