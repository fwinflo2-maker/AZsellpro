"use client";

import { askConfirm } from "@/lib/dialogs";
import { DeleteButton } from "@/components/delete-button";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Pencil, X } from "lucide-react";
import { saveCurrencyAction, saveTaxRateAction } from "../actions";
import { Spinner } from "@/components/spinner";
import { rowEdit } from "@/components/popup";

interface CurrencyRow { id: string; code: string; name: string; symbol: string; rate: number; effectiveFrom: string; isActive: boolean }
interface TaxRow { id: string; code: string; label: string; rate: number; type: string; effectiveFrom: string; effectiveTo: string; isActive: boolean }

const input = { width: "100%", padding: "9px 11px", borderRadius: 9, border: "1px solid var(--line)", background: "var(--surface)", font: "inherit", fontSize: 13, color: "var(--ink)" };
const TAX_TYPES = [{ v: "VAT", l: "TVA" }, { v: "WITHHOLDING", l: "Retenue" }, { v: "ADVANCE", l: "Acompte" }] as const;

export function ReferentielsSection({ currencies, taxRates, canEdit }: {
  currencies: CurrencyRow[]; taxRates: TaxRow[]; canEdit: boolean;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [curForm, setCurForm] = useState<CurrencyRow | "new" | null>(null);
  const [taxForm, setTaxForm] = useState<TaxRow | "new" | null>(null);

  const [cur, setCur] = useState({ code: "", name: "", symbol: "", rate: "", effectiveFrom: "", isActive: true });
  const [tax, setTax] = useState({ code: "", label: "", rate: "", type: "VAT" as string, effectiveFrom: "", effectiveTo: "", isActive: true });

  function openCur(c?: CurrencyRow) {
    setCur(c ? { code: c.code, name: c.name, symbol: c.symbol, rate: String(c.rate), effectiveFrom: c.effectiveFrom, isActive: c.isActive }
      : { code: "", name: "", symbol: "", rate: "", effectiveFrom: "", isActive: true });
    setCurForm(c ?? "new"); setError(null);
  }
  function openTax(t?: TaxRow) {
    setTax(t ? { code: t.code, label: t.label, rate: String(t.rate), type: t.type, effectiveFrom: t.effectiveFrom, effectiveTo: t.effectiveTo, isActive: t.isActive }
      : { code: "", label: "", rate: "", type: "VAT", effectiveFrom: "", effectiveTo: "", isActive: true });
    setTaxForm(t ?? "new"); setError(null);
  }

  function submitCur(e: React.FormEvent) {
    e.preventDefault(); setError(null);
    const editing = curForm !== "new" && curForm ? curForm : null;
    startTransition(async () => {
      const res = await saveCurrencyAction({
        id: editing?.id, code: cur.code, name: cur.name, symbol: cur.symbol || undefined,
        rate: Number(cur.rate.replace(",", ".")), effectiveFrom: cur.effectiveFrom || null, isActive: cur.isActive,
      });
      if (!res.ok) setError(res.error ?? "Erreur.");
      else { setCurForm(null); setNotice(res.message ?? "OK."); router.refresh(); }
    });
  }
  async function submitTax(e: React.FormEvent) {
    e.preventDefault(); setError(null);
    // Modification sensible (taxes) : confirmation explicite exigée (PROMPT E).
    if (!await askConfirm(`Confirmer l'enregistrement de la taxe ${tax.code} à ${tax.rate} % ? Ce taux sera appliqué aux prochaines écritures.`)) return;
    const editing = taxForm !== "new" && taxForm ? taxForm : null;
    startTransition(async () => {
      const res = await saveTaxRateAction({
        id: editing?.id, code: tax.code, label: tax.label, rate: Number(tax.rate.replace(",", ".")),
        type: tax.type as "VAT" | "WITHHOLDING" | "ADVANCE",
        effectiveFrom: tax.effectiveFrom || null, effectiveTo: tax.effectiveTo || null, isActive: tax.isActive,
      });
      if (!res.ok) setError(res.error ?? "Erreur.");
      else { setTaxForm(null); setNotice(res.message ?? "OK."); router.refresh(); }
    });
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      {error && <p className="form-error">{error}</p>}
      {notice && <p style={{ color: "var(--green)", fontSize: 12.5, fontWeight: 600 }}>{notice}</p>}

      <section className="card">
        <header className="card-head">
          <div><h2>Devises &amp; taux</h2><p>Taux exprimé en FCFA pour 1 unité de devise.</p></div>
          {canEdit && <button className="btn btn-primary btn-sm" onClick={() => openCur()}>+ Devise</button>}
        </header>
        <div className="table-wrap">
          <table className="tbl">
            <thead><tr><th>Code</th><th>Nom</th><th>Symbole</th><th className="num">Taux (FCFA)</th><th>En vigueur du</th><th>Statut</th><th /></tr></thead>
            <tbody>
              {currencies.map((c) => (
                <tr key={c.id} {...rowEdit(canEdit && (() => openCur(c)))}>
                  <td className="cell-strong num">{c.code}</td><td>{c.name}</td><td className="cell-muted">{c.symbol || "—"}</td>
                  <td className="num cell-strong">{c.rate.toLocaleString("fr-FR")}</td>
                  <td className="cell-muted">{c.effectiveFrom || "—"}</td>
                  <td><span className={`pill ${c.isActive ? "green" : "gray"}`}><i />{c.isActive ? "Active" : "Inactive"}</span></td>
                  <td style={{ textAlign: "right" }}>{canEdit && <button className="icon-btn" onClick={() => openCur(c)}><Pencil size={14} /></button>}{canEdit && <DeleteButton kind="currency" id={c.id} name={c.code} />}</td>
                </tr>
              ))}
              {currencies.length === 0 && <tr><td colSpan={7} style={{ textAlign: "center", padding: 20, color: "var(--muted)" }}>Aucune devise (XOF implicite).</td></tr>}
            </tbody>
          </table>
        </div>
      </section>

      <section className="card">
        <header className="card-head">
          <div><h2>Taxes</h2><p>TVA, retenues à la source et acomptes avec dates d&apos;application.</p></div>
          {canEdit && <button className="btn btn-primary btn-sm" onClick={() => openTax()}>+ Taxe</button>}
        </header>
        <div className="table-wrap">
          <table className="tbl">
            <thead><tr><th>Code</th><th>Libellé</th><th>Type</th><th className="num">Taux</th><th>Du</th><th>Au</th><th>Statut</th><th /></tr></thead>
            <tbody>
              {taxRates.map((t) => (
                <tr key={t.id} {...rowEdit(canEdit && (() => openTax(t)))}>
                  <td className="cell-strong num">{t.code}</td><td>{t.label}</td>
                  <td><span className="pill blue"><i />{TAX_TYPES.find((x) => x.v === t.type)?.l ?? t.type}</span></td>
                  <td className="num cell-strong">{t.rate} %</td>
                  <td className="cell-muted">{t.effectiveFrom || "—"}</td>
                  <td className="cell-muted">{t.effectiveTo || "—"}</td>
                  <td><span className={`pill ${t.isActive ? "green" : "gray"}`}><i />{t.isActive ? "Active" : "Inactive"}</span></td>
                  <td style={{ textAlign: "right" }}>{canEdit && <button className="icon-btn" onClick={() => openTax(t)}><Pencil size={14} /></button>}{canEdit && <DeleteButton kind="taxRate" id={t.id} name={t.code} />}</td>
                </tr>
              ))}
              {taxRates.length === 0 && <tr><td colSpan={8} style={{ textAlign: "center", padding: 20, color: "var(--muted)" }}>Aucune taxe configurée.</td></tr>}
            </tbody>
          </table>
        </div>
      </section>

      {curForm && (
        <Modal title={curForm === "new" ? "Nouvelle devise" : `Devise ${cur.code}`} onClose={() => setCurForm(null)}>
          <form onSubmit={submitCur} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <div className="form-grid-2">
              <label className="field"><span>Code ISO *</span><input style={input} value={cur.code} onChange={(e) => setCur({ ...cur, code: e.target.value.toUpperCase() })} maxLength={3} required disabled={curForm !== "new"} /></label>
              <label className="field"><span>Nom</span><input style={input} value={cur.name} onChange={(e) => setCur({ ...cur, name: e.target.value })} /></label>
              <label className="field"><span>Symbole</span><input style={input} value={cur.symbol} onChange={(e) => setCur({ ...cur, symbol: e.target.value })} /></label>
              <label className="field"><span>Taux (FCFA / unité) *</span><input style={input} value={cur.rate} onChange={(e) => setCur({ ...cur, rate: e.target.value })} inputMode="decimal" required /></label>
              <label className="field"><span>En vigueur du</span><input style={input} type="date" value={cur.effectiveFrom} onChange={(e) => setCur({ ...cur, effectiveFrom: e.target.value })} /></label>
              <label className="field"><span>Active</span>
                <select style={input} value={cur.isActive ? "1" : "0"} onChange={(e) => setCur({ ...cur, isActive: e.target.value === "1" })}>
                  <option value="1">Oui</option><option value="0">Non</option>
                </select></label>
            </div>
            {error && <p className="form-error">{error}</p>}
            <footer className="modal-foot" style={{ padding: 0 }}>
              <button type="button" className="btn btn-secondary" onClick={() => setCurForm(null)}>Annuler</button>
              <button type="submit" className="btn btn-primary" disabled={pending}>{pending ? <><Spinner size={13} /> …</> : "Enregistrer"}</button>
            </footer>
          </form>
        </Modal>
      )}

      {taxForm && (
        <Modal title={taxForm === "new" ? "Nouvelle taxe" : `Taxe ${tax.code}`} onClose={() => setTaxForm(null)}>
          <form onSubmit={submitTax} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <div className="form-grid-2">
              <label className="field"><span>Code *</span><input style={input} value={tax.code} onChange={(e) => setTax({ ...tax, code: e.target.value.toUpperCase() })} maxLength={10} required disabled={taxForm !== "new"} /></label>
              <label className="field"><span>Libellé *</span><input style={input} value={tax.label} onChange={(e) => setTax({ ...tax, label: e.target.value })} required /></label>
              <label className="field"><span>Type</span>
                <select style={input} value={tax.type} onChange={(e) => setTax({ ...tax, type: e.target.value })}>
                  {TAX_TYPES.map((t) => <option key={t.v} value={t.v}>{t.l}</option>)}
                </select></label>
              <label className="field"><span>Taux (%) *</span><input style={input} value={tax.rate} onChange={(e) => setTax({ ...tax, rate: e.target.value })} inputMode="decimal" required /></label>
              <label className="field"><span>Du</span><input style={input} type="date" value={tax.effectiveFrom} onChange={(e) => setTax({ ...tax, effectiveFrom: e.target.value })} /></label>
              <label className="field"><span>Au</span><input style={input} type="date" value={tax.effectiveTo} onChange={(e) => setTax({ ...tax, effectiveTo: e.target.value })} /></label>
              <label className="field"><span>Active</span>
                <select style={input} value={tax.isActive ? "1" : "0"} onChange={(e) => setTax({ ...tax, isActive: e.target.value === "1" })}>
                  <option value="1">Oui</option><option value="0">Non</option>
                </select></label>
            </div>
            {error && <p className="form-error">{error}</p>}
            <footer className="modal-foot" style={{ padding: 0 }}>
              <button type="button" className="btn btn-secondary" onClick={() => setTaxForm(null)}>Annuler</button>
              <button type="submit" className="btn btn-primary" disabled={pending}>{pending ? <><Spinner size={13} /> …</> : "Enregistrer"}</button>
            </footer>
          </form>
        </Modal>
      )}
    </div>
  );
}

function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" style={{ maxWidth: 560 }} onClick={(e) => e.stopPropagation()}>
        <header className="modal-head">
          <div><h3>{title}</h3></div>
          <button className="icon-btn" onClick={onClose} aria-label="Fermer"><X size={16} /></button>
        </header>
        <div className="modal-body">{children}</div>
      </div>
    </div>
  );
}
