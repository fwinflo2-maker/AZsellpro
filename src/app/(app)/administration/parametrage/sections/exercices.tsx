"use client";

import { askConfirm, askText } from "@/lib/dialogs";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Plus, Lock, Unlock, Pencil, X } from "lucide-react";
import { saveFiscalYearAction, closeFiscalYearAction, reopenFiscalYearAction } from "../actions";
import { Spinner } from "@/components/spinner";
import { rowEdit } from "@/components/popup";

interface Fy { id: string; label: string; status: string; startDate: string; endDate: string }

const STATUS_PILL: Record<string, string> = { OPEN: "green", CLOSING: "amber", CLOSED: "gray" };
const STATUS_LABEL: Record<string, string> = { OPEN: "Ouvert", CLOSING: "En clôture", CLOSED: "Clôturé" };

export function ExercicesSection({ years, canEdit, canClose, canReopen }: {
  years: Fy[]; canEdit: boolean; canClose: boolean; canReopen: boolean;
}) {
  const router = useRouter();
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<Fy | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [form, setForm] = useState({ label: "", startDate: "", endDate: "" });

  const input = { width: "100%", padding: "9px 11px", borderRadius: 9, border: "1px solid var(--line)", background: "var(--surface)", font: "inherit", fontSize: 13, color: "var(--ink)" };

  function openCreate() {
    setEditing(null);
    const y = new Date().getFullYear();
    setForm({ label: `${y}`, startDate: `${y}-01-01`, endDate: `${y}-12-31` });
    setError(null); setShowForm(true);
  }
  function openEdit(f: Fy) { setEditing(f); setForm({ label: f.label, startDate: f.startDate, endDate: f.endDate }); setError(null); setShowForm(true); }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    startTransition(async () => {
      const res = await saveFiscalYearAction({ id: editing?.id, ...form });
      if (!res.ok) setError(res.error ?? "Erreur.");
      else { setShowForm(false); setNotice(res.message ?? "Enregistré."); router.refresh(); }
    });
  }

  function act(fn: () => Promise<{ ok: boolean; error?: string; message?: string }>) {
    setError(null); setNotice(null);
    startTransition(async () => {
      const res = await fn();
      if (!res.ok) setError(res.error ?? "Erreur.");
      else { setNotice(res.message ?? "OK."); router.refresh(); }
    });
  }

  return (
    <section className="card">
      <header className="card-head">
        <div><h2>Exercices comptables</h2><p>Ouverture, clôture et réouverture contrôlée. Un exercice clôturé refuse les nouvelles écritures.</p></div>
        {canEdit && <button className="btn btn-primary btn-sm" onClick={openCreate}><Plus size={14} /> Nouvel exercice</button>}
      </header>
      {error && <p className="form-error" style={{ margin: "0 16px 10px" }}>{error}</p>}
      {notice && <p style={{ margin: "0 16px 10px", color: "var(--green)", fontSize: 12.5, fontWeight: 600 }}>{notice}</p>}

      <div className="table-wrap">
        <table className="tbl">
          <thead><tr><th>Exercice</th><th>Du</th><th>Au</th><th>Statut</th><th /></tr></thead>
          <tbody>
            {years.map((f) => (
              <tr key={f.id} {...rowEdit(canEdit && f.status === "OPEN" && (() => openEdit(f)))}>
                <td className="cell-strong">{f.label}</td>
                <td className="cell-muted">{f.startDate}</td>
                <td className="cell-muted">{f.endDate}</td>
                <td><span className={`pill ${STATUS_PILL[f.status] ?? "gray"}`}><i />{STATUS_LABEL[f.status] ?? f.status}</span></td>
                <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                  {canEdit && f.status === "OPEN" && (
                    <button className="icon-btn" title="Modifier" onClick={() => openEdit(f)}><Pencil size={14} /></button>
                  )}
                  {canClose && f.status === "OPEN" && (
                    <button className="btn btn-secondary btn-sm" disabled={pending}
                      onClick={async () => { if (await askConfirm(`Clôturer l'exercice ${f.label} ? Les écritures seront refusées ensuite.`)) act(() => closeFiscalYearAction(f.id)); }}>
                      {pending ? <Spinner size={13} /> : <Lock size={13} />} Clôturer
                    </button>
                  )}
                  {canReopen && f.status === "CLOSED" && (
                    <button className="btn btn-secondary btn-sm" disabled={pending}
                      onClick={async () => {
                        const reason = await askText(`Motif de réouverture de l'exercice ${f.label} (obligatoire) :`);
                        if (!reason?.trim()) return;
                        act(() => reopenFiscalYearAction(f.id, reason.trim()));
                      }}>
                      {pending ? <Spinner size={13} /> : <Unlock size={13} />} Rouvrir
                    </button>
                  )}
                </td>
              </tr>
            ))}
            {years.length === 0 && (
              <tr><td colSpan={5} style={{ textAlign: "center", padding: 24, color: "var(--muted)" }}>Aucun exercice — créez le premier.</td></tr>
            )}
          </tbody>
        </table>
      </div>

      {showForm && (
        <div className="modal-backdrop" onClick={() => setShowForm(false)}>
          <div className="modal-card" style={{ maxWidth: 480 }} onClick={(e) => e.stopPropagation()}>
            <header className="modal-head">
              <div><h3>{editing ? "Modifier l'exercice" : "Nouvel exercice"}</h3><p>Période comptable.</p></div>
              <button className="icon-btn" onClick={() => setShowForm(false)} aria-label="Fermer"><X size={16} /></button>
            </header>
            <form onSubmit={submit} className="modal-body" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <label className="field"><span>Libellé</span><input style={input} value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} placeholder="2026" required /></label>
              <div className="form-grid-2">
                <label className="field"><span>Début</span><input style={input} type="date" value={form.startDate} onChange={(e) => setForm({ ...form, startDate: e.target.value })} required /></label>
                <label className="field"><span>Fin</span><input style={input} type="date" value={form.endDate} onChange={(e) => setForm({ ...form, endDate: e.target.value })} required /></label>
              </div>
              {error && <p className="form-error">{error}</p>}
              <footer className="modal-foot" style={{ padding: 0 }}>
                <button type="button" className="btn btn-secondary" onClick={() => setShowForm(false)}>Annuler</button>
                <button type="submit" className="btn btn-primary" disabled={pending}>{pending ? <><Spinner size={13} /> …</> : "Enregistrer"}</button>
              </footer>
            </form>
          </div>
        </div>
      )}
    </section>
  );
}
