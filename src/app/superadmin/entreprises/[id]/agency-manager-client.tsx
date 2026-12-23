"use client";

import { askConfirm } from "@/lib/dialogs";
import { useState, useTransition, type CSSProperties } from "react";
import { Pencil, Plus, Power, Trash2, X } from "lucide-react";
import { deleteAgencyAction, saveAgencyAction, toggleAgencyAction, updateAgencyAction } from "../../actions";
import { Spinner } from "@/components/spinner";

interface AgencyRow {
  id: string;
  name: string;
  code: string;
  type: "AGENCE" | "DEPOT" | "POINT_OF_SALE";
  typeLabel: string;
  address: string;
  phone: string;
  isActive: boolean;
  users: number;
  caisses: number;
  documents: number;
  parentLabel: string;
}

const TYPES = [
  { value: "AGENCE", label: "Agence" },
  { value: "DEPOT", label: "Dépôt" },
  { value: "POINT_OF_SALE", label: "Point de vente" },
];

const EMPTY = { name: "", code: "", type: "AGENCE" as AgencyRow["type"], address: "", phone: "" };

export function AgencyManager({ companyId, agencies }: { companyId: string; agencies: AgencyRow[] }) {
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<AgencyRow | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [form, setForm] = useState(EMPTY);

  const inputStyle: CSSProperties = {
    width: "100%", padding: "9px 11px", borderRadius: 9, border: "1px solid var(--line)",
    background: "var(--surface)", font: "inherit", fontSize: 13, color: "var(--ink)",
  };

  function openCreate() {
    setEditing(null);
    setForm(EMPTY);
    setError(null);
    setShowForm(true);
  }

  function openEdit(a: AgencyRow) {
    setEditing(a);
    setForm({ name: a.name, code: a.code, type: a.type, address: a.address, phone: a.phone });
    setError(null);
    setShowForm(true);
  }

  function submit() {
    setError(null);
    startTransition(async () => {
      const res = editing
        ? await updateAgencyAction(companyId, editing.id, form)
        : await saveAgencyAction(companyId, form);
      if (res.ok) {
        setShowForm(false);
        setEditing(null);
        setForm(EMPTY);
      } else setError(res.error ?? "Erreur.");
    });
  }

  async function toggle(a: AgencyRow) {
    if (a.isActive) {
      const ok = await askConfirm(`Désactiver l'agence ${a.code} ? Les utilisateurs rattachés perdront l'accès à ce site.`);
      if (!ok) return;
    }
    setError(null);
    startTransition(async () => {
      const res = await toggleAgencyAction(companyId, a.id, !a.isActive);
      if (!res.ok) setError(res.error ?? "Erreur.");
    });
  }

  async function remove(a: AgencyRow) {
    if (!await askConfirm(`Supprimer DÉFINITIVEMENT l'agence ${a.code} « ${a.name} » ?\n\nLa suppression n'est possible que si elle ne contient aucune donnée — sinon désactivez-la.`)) return;
    setError(null);
    startTransition(async () => {
      const res = await deleteAgencyAction(companyId, a.id);
      if (!res.ok) setError(res.error ?? "Erreur.");
    });
  }

  return (
    <section className="card">
      <header className="card-head">
        <div>
          <h2>Agences &amp; sites</h2>
          <p>Une entreprise peut avoir une seule agence ou plusieurs sites (dépôts, points de vente).</p>
        </div>
        <button className="btn btn-primary btn-sm" onClick={openCreate}><Plus size={14} /> Ajouter une agence</button>
      </header>
      {error && <p className="form-error" style={{ margin: "0 16px 10px" }}>{error}</p>}
      <div className="table-wrap">
        <table className="tbl">
          <thead>
            <tr><th>Code</th><th>Nom</th><th>Type</th><th>Contact</th><th className="num">Users</th><th className="num">Caisses</th><th className="num">Docs</th><th>Statut</th><th /></tr>
          </thead>
          <tbody>
            {agencies.map((a) => (
              <tr key={a.id} style={{ opacity: a.isActive ? 1 : 0.55 }}>
                <td className="cell-strong num">{a.code}</td>
                <td className="cell-strong">
                  {a.name}
                  {(a.parentLabel || a.address) && (
                    <div className="cell-muted">
                      {a.parentLabel && <div>↳ {a.parentLabel}</div>}
                      {a.address && <div>{a.address}</div>}
                    </div>
                  )}
                </td>
                <td><span className="pill blue"><i />{a.typeLabel}</span></td>
                <td className="cell-muted">{a.phone || "—"}</td>
                <td className="num">{a.users}</td>
                <td className="num">{a.caisses}</td>
                <td className="num">{a.documents}</td>
                <td><span className={`pill ${a.isActive ? "green" : "gray"}`}><i />{a.isActive ? "Active" : "Inactive"}</span></td>
                <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                  <button className="icon-btn" title="Modifier" disabled={pending} onClick={() => openEdit(a)}>
                    <Pencil size={14} />
                  </button>
                  <button className="icon-btn" title={a.isActive ? "Désactiver" : "Réactiver"} disabled={pending}
                    onClick={() => toggle(a)} style={{ color: a.isActive ? "var(--red)" : "var(--green)" }}>
                    <Power size={14} />
                  </button>
                  <button className="icon-btn" title="Supprimer définitivement" disabled={pending}
                    onClick={() => remove(a)} style={{ color: "var(--red)" }}>
                    <Trash2 size={14} />
                  </button>
                </td>
              </tr>
            ))}
            {agencies.length === 0 && <tr><td colSpan={9} style={{ textAlign: "center", padding: 20, color: "var(--muted)" }}>Aucune agence enregistrée.</td></tr>}
          </tbody>
        </table>
      </div>

      {showForm && (
        <div className="modal-backdrop" onClick={() => setShowForm(false)}>
          <div className="modal-card" style={{ maxWidth: 560 }} onClick={(e) => e.stopPropagation()}>
            <header className="modal-head">
              <div><h3>{editing ? "Modifier l'agence / site" : "Nouvelle agence / site"}</h3><p>{editing ? `${editing.code} — ${editing.name}` : "Rattachée à cette entreprise."}</p></div>
              <button className="icon-btn" onClick={() => setShowForm(false)} aria-label="Fermer"><X size={16} /></button>
            </header>
            <div className="modal-body">
              <div className="form-grid-2">
                <label className="field"><span>Nom</span><input style={inputStyle} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Agence A — Bacongo" /></label>
                <label className="field"><span>Code</span><input style={inputStyle} value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })} placeholder="AGA" maxLength={10} /></label>
                <label className="field"><span>Type</span>
                  <select style={inputStyle} value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value as AgencyRow["type"] })}>
                    {TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
                  </select>
                </label>
                <label className="field"><span>Téléphone</span><input style={inputStyle} value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} placeholder="+242 …" /></label>
              </div>
              <label className="field"><span>Adresse</span><input style={inputStyle} value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} placeholder="Ville, quartier…" /></label>
              {error && <p className="form-error">{error}</p>}
            </div>
            <footer className="modal-foot">
              <button className="btn btn-secondary" onClick={() => setShowForm(false)}>Annuler</button>
              <button className="btn btn-primary" onClick={submit} disabled={pending}>{pending ? <><Spinner size={13} /> Enregistrement…</> : editing ? "Enregistrer" : "Créer"}</button>
            </footer>
          </div>
        </div>
      )}
    </section>
  );
}
