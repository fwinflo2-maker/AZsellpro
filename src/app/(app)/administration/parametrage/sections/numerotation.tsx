"use client";

import { askConfirm } from "@/lib/dialogs";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Pencil, X } from "lucide-react";
import { saveSequenceAction } from "../actions";
import { Spinner } from "@/components/spinner";

interface Seq { id: string; docType: string; agencyId: string; agencyLabel: string; prefix: string; nextNumber: number; padding: number; pattern: string }
interface AgencyOpt { id: string; code: string; name: string }

const DOC_TYPES = [
  { v: "FAC", l: "Facture" }, { v: "DEV", l: "Devis" }, { v: "BC", l: "Bon de commande" },
  { v: "BL", l: "Bon de livraison" }, { v: "BRC", l: "Bon de réception" }, { v: "BR", l: "Bon de retour" },
  { v: "AC", l: "Avoir client" }, { v: "TR", l: "Transfert" }, { v: "AJ", l: "Ajustement" }, { v: "INV", l: "Inventaire" },
];
const PATTERN_HELP = "Variables : {prefix} {year} {number} ou {number:4}";
const input = { width: "100%", padding: "9px 11px", borderRadius: 9, border: "1px solid var(--line)", background: "var(--surface)", font: "inherit", fontSize: 13, color: "var(--ink)" };

export function NumerotationSection({ sequences, agencies, canEdit }: {
  sequences: Seq[]; agencies: AgencyOpt[]; canEdit: boolean;
}) {
  const router = useRouter();
  const [editing, setEditing] = useState<Seq | null>(null);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [form, setForm] = useState({ docType: "FAC", agencyId: "", prefix: "", nextNumber: "1", padding: "5", pattern: "{prefix}-{year}-{number}" });

  function openEdit(s: Seq) {
    setEditing(s); setCreating(false);
    setForm({ docType: s.docType, agencyId: s.agencyId, prefix: s.prefix, nextNumber: String(s.nextNumber), padding: String(s.padding), pattern: s.pattern });
    setError(null);
  }
  function openCreate() {
    setEditing(null); setCreating(true);
    setForm({ docType: "FAC", agencyId: "", prefix: "FAC", nextNumber: "1", padding: "5", pattern: "{prefix}-{year}-{number}" });
    setError(null);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault(); setError(null);
    // Numérotation = paramètre sensible : confirmation explicite (PROMPT E).
    if (!await askConfirm(`Confirmer la numérotation ${form.docType} → prochain n° ${form.nextNumber} (${form.pattern}) ?`)) return;
    startTransition(async () => {
      const res = await saveSequenceAction({
        docType: form.docType, agencyId: form.agencyId || null,
        prefix: form.prefix, nextNumber: Number(form.nextNumber),
        padding: Number(form.padding), pattern: form.pattern,
      });
      if (!res.ok) setError(res.error ?? "Erreur.");
      else { setEditing(null); setCreating(false); setNotice(res.message ?? "OK."); router.refresh(); }
    });
  }

  const showForm = editing || creating;
  const preview = form.pattern
    .replace("{prefix}", form.prefix || form.docType)
    .replace("{year}", String(new Date().getFullYear()))
    .replace(/\{number(?::(\d+))?\}/, (_, p?: string) => String(Math.max(1, Number(form.nextNumber) || 1)).padStart(Number(p ?? form.padding), "0"));

  return (
    <section className="card">
      <header className="card-head">
        <div><h2>Numérotation des documents</h2><p>Compteurs par type et par agence — sans trou ni doublon (incrément atomique, remise à zéro annuelle sur {"{year}"}).</p></div>
        {canEdit && <button className="btn btn-primary btn-sm" onClick={openCreate}>+ Séquence</button>}
      </header>
      {notice && <p style={{ margin: "0 16px 10px", color: "var(--green)", fontSize: 12.5, fontWeight: 600 }}>{notice}</p>}

      <div className="table-wrap">
        <table className="tbl">
          <thead><tr><th>Type</th><th>Périmètre</th><th>Préfixe</th><th className="num">Prochain n°</th><th>Format</th><th>Aperçu</th><th /></tr></thead>
          <tbody>
            {sequences.map((s) => {
              const pv = s.pattern.replace("{prefix}", s.prefix || s.docType).replace("{year}", String(new Date().getFullYear()))
                .replace(/\{number(?::(\d+))?\}/, (_, p?: string) => String(s.nextNumber).padStart(Number(p ?? s.padding), "0"));
              return (
                <tr key={s.id}>
                  <td className="cell-strong">{DOC_TYPES.find((d) => d.v === s.docType)?.l ?? s.docType} <span className="cell-muted num">({s.docType})</span></td>
                  <td className="cell-muted">{s.agencyLabel}</td>
                  <td className="num">{s.prefix || "—"}</td>
                  <td className="num cell-strong">{s.nextNumber}</td>
                  <td className="cell-muted" style={{ fontSize: 11.5 }}>{s.pattern}</td>
                  <td className="cell-muted num">{pv}</td>
                  <td style={{ textAlign: "right" }}>{canEdit && <button className="icon-btn" onClick={() => openEdit(s)}><Pencil size={14} /></button>}</td>
                </tr>
              );
            })}
            {sequences.length === 0 && (
              <tr><td colSpan={7} style={{ textAlign: "center", padding: 24, color: "var(--muted)" }}>Aucune séquence — les documents utiliseront les valeurs par défaut.</td></tr>
            )}
          </tbody>
        </table>
      </div>

      {showForm && (
        <div className="modal-backdrop" onClick={() => { setEditing(null); setCreating(false); }}>
          <div className="modal-card" style={{ maxWidth: 560 }} onClick={(e) => e.stopPropagation()}>
            <header className="modal-head">
              <div><h3>{editing ? "Modifier la numérotation" : "Nouvelle numérotation"}</h3><p>{PATTERN_HELP}</p></div>
              <button className="icon-btn" onClick={() => { setEditing(null); setCreating(false); }} aria-label="Fermer"><X size={16} /></button>
            </header>
            <form onSubmit={submit} className="modal-body" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <div className="form-grid-2">
                <label className="field"><span>Type de document *</span>
                  <select style={input} value={form.docType} onChange={(e) => setForm({ ...form, docType: e.target.value, prefix: e.target.value })} disabled={!!editing}>
                    {DOC_TYPES.map((d) => <option key={d.v} value={d.v}>{d.l} ({d.v})</option>)}
                  </select></label>
                <label className="field"><span>Périmètre</span>
                  <select style={input} value={form.agencyId} onChange={(e) => setForm({ ...form, agencyId: e.target.value })}>
                    <option value="">Central (toutes agences)</option>
                    {agencies.map((a) => <option key={a.id} value={a.id}>{a.code} — {a.name}</option>)}
                  </select></label>
                <label className="field"><span>Préfixe</span><input style={input} value={form.prefix} onChange={(e) => setForm({ ...form, prefix: e.target.value })} /></label>
                <label className="field"><span>Prochain numéro *</span><input style={input} type="number" min={1} value={form.nextNumber} onChange={(e) => setForm({ ...form, nextNumber: e.target.value })} required /></label>
                <label className="field"><span>Padding</span><input style={input} type="number" min={1} max={10} value={form.padding} onChange={(e) => setForm({ ...form, padding: e.target.value })} /></label>
                <label className="field"><span>Motif</span><input style={input} value={form.pattern} onChange={(e) => setForm({ ...form, pattern: e.target.value })} /></label>
              </div>
              <div className="card" style={{ padding: "10px 14px", background: "var(--bg, #f7f9fc)" }}>
                <small className="cell-muted">Aperçu du prochain document :</small>{" "}
                <span className="num cell-strong">{preview}</span>
              </div>
              {error && <p className="form-error">{error}</p>}
              <footer className="modal-foot" style={{ padding: 0 }}>
                <button type="button" className="btn btn-secondary" onClick={() => { setEditing(null); setCreating(false); }}>Annuler</button>
                <button type="submit" className="btn btn-primary" disabled={pending}>{pending ? <><Spinner size={13} /> …</> : "Enregistrer"}</button>
              </footer>
            </form>
          </div>
        </div>
      )}
    </section>
  );
}
