"use client";

import { askConfirm } from "@/lib/dialogs";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Pencil, Trash2, X, Eye } from "lucide-react";
import { saveTemplateAction, deleteTemplateAction } from "../actions";
import { Spinner } from "@/components/spinner";

interface Template {
  id: string; docType: string; name: string;
  headerText: string; footerText: string; legalMentions: string;
  showLogo: boolean; showPrices: boolean; isDefault: boolean;
}

const DOC_TYPES = [
  { v: "FAC", l: "Facture" }, { v: "DEV", l: "Devis" }, { v: "BL", l: "Bon de livraison" },
  { v: "BRC", l: "Bon de réception" }, { v: "BR", l: "Bon de retour" }, { v: "AC", l: "Avoir" }, { v: "TKT", l: "Ticket de caisse" },
];
const EMPTY = { docType: "FAC", name: "", headerText: "", footerText: "", legalMentions: "", showLogo: true, showPrices: true, isDefault: false };
const input = { width: "100%", padding: "9px 11px", borderRadius: 9, border: "1px solid var(--line)", background: "var(--surface)", font: "inherit", fontSize: 13, color: "var(--ink)" };

export function ModelesSection({ templates, companyName, canEdit, canDelete }: {
  templates: Template[]; companyName: string; canEdit: boolean; canDelete: boolean;
}) {
  const router = useRouter();
  const [editing, setEditing] = useState<Template | null>(null);
  const [creating, setCreating] = useState(false);
  const [preview, setPreview] = useState<Template | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [form, setForm] = useState({ ...EMPTY });

  function openEdit(t: Template) {
    setEditing(t); setCreating(false);
    setForm({ docType: t.docType, name: t.name, headerText: t.headerText, footerText: t.footerText, legalMentions: t.legalMentions, showLogo: t.showLogo, showPrices: t.showPrices, isDefault: t.isDefault });
    setError(null);
  }
  function openCreate() { setEditing(null); setCreating(true); setForm({ ...EMPTY }); setError(null); }

  function submit(e: React.FormEvent) {
    e.preventDefault(); setError(null);
    startTransition(async () => {
      const res = await saveTemplateAction({ id: editing?.id, ...form });
      if (!res.ok) setError(res.error ?? "Erreur.");
      else { setEditing(null); setCreating(false); setNotice(res.message ?? "OK."); router.refresh(); }
    });
  }

  async function remove(id: string) {
    if (!await askConfirm("Supprimer ce modèle ?")) return;
    startTransition(async () => {
      const res = await deleteTemplateAction(id);
      if (!res.ok) setError(res.error ?? "Erreur.");
      else router.refresh();
    });
  }

  const showForm = editing || creating;
  const byType = new Map<string, Template[]>();
  for (const t of templates) {
    const arr = byType.get(t.docType) ?? [];
    arr.push(t); byType.set(t.docType, arr);
  }

  return (
    <section className="card">
      <header className="card-head">
        <div><h2>Modèles de documents</h2><p>En-têtes, mentions légales et options d&apos;impression par type de document.</p></div>
        {canEdit && <button className="btn btn-primary btn-sm" onClick={openCreate}>+ Modèle</button>}
      </header>
      {notice && <p style={{ margin: "0 16px 10px", color: "var(--green)", fontSize: 12.5, fontWeight: 600 }}>{notice}</p>}
      {error && !showForm && <p className="form-error" style={{ margin: "0 16px 10px" }}>{error}</p>}

      <div style={{ display: "flex", flexDirection: "column", gap: 14, padding: "0 16px 16px" }}>
        {DOC_TYPES.map((dt) => {
          const list = byType.get(dt.v) ?? [];
          if (!list.length) return null;
          return (
            <div key={dt.v}>
              <div className="cell-strong" style={{ fontSize: 12, marginBottom: 6 }}>{dt.l} ({dt.v})</div>
              <div className="table-wrap">
                <table className="tbl">
                  <tbody>
                    {list.map((t) => (
                      <tr key={t.id}>
                        <td className="cell-strong">{t.name}{t.isDefault && <span className="pill green" style={{ marginLeft: 8 }}><i />Défaut</span>}</td>
                        <td className="cell-muted" style={{ fontSize: 12 }}>{t.headerText?.slice(0, 60) || "—"}</td>
                        <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                          <button className="icon-btn" title="Aperçu" onClick={() => setPreview(t)}><Eye size={14} /></button>
                          {canEdit && <button className="icon-btn" title="Modifier" onClick={() => openEdit(t)}><Pencil size={14} /></button>}
                          {canDelete && <button className="icon-btn" title="Supprimer" onClick={() => remove(t.id)} style={{ color: "var(--red)" }}><Trash2 size={14} /></button>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          );
        })}
        {templates.length === 0 && (
          <p style={{ textAlign: "center", padding: 24, color: "var(--muted)" }}>Aucun modèle — les documents utilisent la mise en page par défaut.</p>
        )}
      </div>

      {showForm && (
        <div className="modal-backdrop" onClick={() => { setEditing(null); setCreating(false); }}>
          <div className="modal-card" style={{ maxWidth: 640 }} onClick={(e) => e.stopPropagation()}>
            <header className="modal-head">
              <div><h3>{editing ? "Modifier le modèle" : "Nouveau modèle"}</h3><p>Variables supportées : {"{societe}"}, {"{client}"}, {"{reference}"}, {"{date}"}, {"{echeance}"}, {"{total}"}, {"{agence}"} — appliquées aux aperçus A4 et PDF.</p></div>
              <button className="icon-btn" onClick={() => { setEditing(null); setCreating(false); }} aria-label="Fermer"><X size={16} /></button>
            </header>
            <form onSubmit={submit} className="modal-body" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <div className="form-grid-2">
                <label className="field"><span>Type de document *</span>
                  <select style={input} value={form.docType} onChange={(e) => setForm({ ...form, docType: e.target.value })} disabled={!!editing}>
                    {DOC_TYPES.map((d) => <option key={d.v} value={d.v}>{d.l} ({d.v})</option>)}
                  </select></label>
                <label className="field"><span>Nom *</span><input style={input} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required /></label>
              </div>
              <label className="field"><span>Texte d&apos;en-tête</span><textarea style={{ ...input, minHeight: 60 }} value={form.headerText} onChange={(e) => setForm({ ...form, headerText: e.target.value })} placeholder="Ex. : Facture — {client}" /></label>
              <label className="field"><span>Mentions légales</span><textarea style={{ ...input, minHeight: 50 }} value={form.legalMentions} onChange={(e) => setForm({ ...form, legalMentions: e.target.value })} placeholder="Ex. : TVA non applicable, art. 293 CGI…" /></label>
              <label className="field"><span>Pied de page</span><textarea style={{ ...input, minHeight: 50 }} value={form.footerText} onChange={(e) => setForm({ ...form, footerText: e.target.value })} placeholder="Ex. : Merci de votre confiance." /></label>
              <div style={{ display: "flex", gap: 18, flexWrap: "wrap" }}>
                <label style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 13 }}>
                  <input type="checkbox" checked={form.showLogo} onChange={(e) => setForm({ ...form, showLogo: e.target.checked })} /> Logo
                </label>
                <label style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 13 }}>
                  <input type="checkbox" checked={form.showPrices} onChange={(e) => setForm({ ...form, showPrices: e.target.checked })} /> Afficher les prix
                </label>
                <label style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 13 }}>
                  <input type="checkbox" checked={form.isDefault} onChange={(e) => setForm({ ...form, isDefault: e.target.checked })} /> Modèle par défaut
                </label>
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

      {preview && (
        <div className="modal-backdrop" onClick={() => setPreview(null)}>
          <div className="modal-card" style={{ maxWidth: 640 }} onClick={(e) => e.stopPropagation()}>
            <header className="modal-head">
              <div><h3>Aperçu — {preview.name}</h3><p>{DOC_TYPES.find((d) => d.v === preview.docType)?.l} · {companyName}</p></div>
              <button className="icon-btn" onClick={() => setPreview(null)} aria-label="Fermer"><X size={16} /></button>
            </header>
            <div className="modal-body" style={{ border: "1px solid var(--line)", borderRadius: 10, padding: 24, fontSize: 13, lineHeight: 1.6 }}>
              {preview.showLogo && <div className="cell-muted" style={{ marginBottom: 8 }}>[Logo]</div>}
              <div className="cell-strong" style={{ fontSize: 15, marginBottom: 12 }}>{companyName}</div>
              {preview.headerText && <p style={{ whiteSpace: "pre-wrap", marginBottom: 12 }}>{preview.headerText}</p>}
              <table className="tbl" style={{ marginBottom: 12 }}>
                <tbody>
                  <tr><td className="cell-muted">Référence</td><td className="num">{preview.docType}-2026-00001</td></tr>
                  <tr><td className="cell-muted">Client</td><td>{"{client}"}</td></tr>
                  <tr><td className="cell-muted">Date</td><td>{new Date().toLocaleDateString("fr-FR")}</td></tr>
                  {preview.showPrices && (
                    <>
                      <tr><td className="cell-muted">Article</td><td className="num">Qté × P.U.</td><td className="num">Total</td></tr>
                      <tr><td>Article exemple</td><td className="num">1 × 10 000</td><td className="num">10 000</td></tr>
                      <tr><td /><td className="cell-muted">TVA</td><td className="num">1 800</td></tr>
                      <tr><td className="cell-strong">Total TTC</td><td /><td className="num cell-strong">11 800 FCFA</td></tr>
                    </>
                  )}
                </tbody>
              </table>
              {preview.legalMentions && <p className="cell-muted" style={{ fontSize: 11, whiteSpace: "pre-wrap" }}>{preview.legalMentions}</p>}
              {preview.footerText && <p className="cell-muted" style={{ fontSize: 11, marginTop: 12, whiteSpace: "pre-wrap" }}>{preview.footerText}</p>}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
