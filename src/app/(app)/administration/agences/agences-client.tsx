"use client";

import { DeleteButton } from "@/components/delete-button";
import { useState, useTransition, type CSSProperties } from "react";
import { Pencil, Plus, Power, X } from "lucide-react";
import { saveAgencyAction, toggleAgencyAction } from "../actions";
import { Spinner } from "@/components/spinner";
import { rowEdit } from "@/components/popup";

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
  parentId: string;
  parentLabel: string;
  managerId: string;
  managerName: string;
}

interface Option { id: string; label: string }

const TYPES = [
  { value: "AGENCE", label: "Agence" },
  { value: "DEPOT", label: "Dépôt" },
  { value: "POINT_OF_SALE", label: "Point de vente" },
];

export function AgencesClient({ agencies, agencyOptions, userOptions, teamOptions, canEdit, canCreate, canDelete }: {
  agencies: AgencyRow[];
  agencyOptions: Option[];
  userOptions: Option[];
  /** Comptes à périmètre agence (les comptes consolidés gardent « toutes agences »). */
  teamOptions: Option[];
  canEdit: boolean;
  /** Création d'agence : réservée au coordinateur (périmètre entreprise). */
  canCreate: boolean;
  canDelete: boolean;
}) {
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<AgencyRow | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const [form, setForm] = useState<{ name: string; code: string; type: "AGENCE" | "DEPOT" | "POINT_OF_SALE"; address: string; phone: string; parentId: string; managerId: string }>({ name: "", code: "", type: "AGENCE", address: "", phone: "", parentId: "", managerId: "" });
  const [team, setTeam] = useState<string[]>([]);

  function openCreate() {
    setEditing(null);
    setTeam([]);
    setForm({ name: "", code: "", type: "AGENCE", address: "", phone: "", parentId: "", managerId: "" });
    setError(null);
    setShowForm(true);
  }

  function openEdit(a: AgencyRow) {
    setEditing(a);
    setTeam([]);
    setForm({ name: a.name, code: a.code, type: a.type, address: a.address, phone: a.phone, parentId: a.parentId, managerId: a.managerId });
    setError(null);
    setShowForm(true);
  }

  function submit() {
    setError(null);
    startTransition(async () => {
      const res = await saveAgencyAction({ id: editing?.id, ...form, parentId: form.parentId || null, managerId: form.managerId || null, userIds: team });
      if (res.ok) setShowForm(false);
      else setError(res.error ?? "Erreur.");
    });
  }

  function toggle(a: AgencyRow) {
    startTransition(async () => {
      const res = await toggleAgencyAction(a.id, !a.isActive);
      if (!res.ok) setError(res.error ?? "Erreur.");
    });
  }

  const inputStyle: CSSProperties = {
    width: "100%", padding: "9px 11px", borderRadius: 9, border: "1px solid var(--line)",
    background: "var(--surface)", font: "inherit", fontSize: 13, color: "var(--ink)",
  };

  return (
    <section className="card">
      <header className="card-head">
        <div>
          <h2>Agences & sites</h2>
          <p>Agences commerciales, dépôts et points de vente. La désactivation conserve l’historique.</p>
        </div>
        {(canEdit || canCreate) && <button className="btn btn-primary btn-sm" onClick={openCreate} disabled={!canCreate} title={canCreate ? undefined : "Réservé au coordinateur de l’entreprise"}><Plus size={14} /> Nouvelle agence</button>}
      </header>

      {error && <p className="form-error" style={{ margin: "0 16px 10px" }}>{error}</p>}

      <div className="table-wrap">
        <table className="tbl">
          <thead>
            <tr><th>Code</th><th>Nom</th><th>Type</th><th>Contact</th><th className="num">Users</th><th className="num">Caisses</th><th className="num">Docs</th><th>Statut</th><th /></tr>
          </thead>
          <tbody>
            {agencies.map((a) => (
              <tr key={a.id} style={{ opacity: a.isActive ? 1 : 0.55 }} {...rowEdit(canEdit && (() => openEdit(a)))}>
                <td className="cell-strong num">{a.code}</td>
                <td className="cell-strong">{a.name}</td>
                <td><span className="pill blue"><i />{a.typeLabel}</span></td>
                <td className="cell-muted">
                  {a.phone || a.address || "—"}
                  {(a.parentLabel || a.managerName) && (
                    <div style={{ fontSize: 11, marginTop: 2 }}>
                      {a.parentLabel && <div>↳ {a.parentLabel}</div>}
                      {a.managerName && <div>Resp. {a.managerName}</div>}
                    </div>
                  )}
                </td>
                <td className="num">{a.users}</td>
                <td className="num">{a.caisses}</td>
                <td className="num">{a.documents}</td>
                <td><span className={`pill ${a.isActive ? "green" : "gray"}`}><i />{a.isActive ? "Active" : "Inactive"}</span></td>
                <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                  {canEdit && <button className="icon-btn" title="Modifier" onClick={() => openEdit(a)}><Pencil size={14} /></button>}
                  {(canEdit || canDelete) && (
                    <button className="icon-btn" title={a.isActive ? "Désactiver" : "Réactiver"} disabled={pending}
                      onClick={() => toggle(a)} style={{ color: a.isActive ? "var(--red)" : "var(--green)" }}>
                      <Power size={14} />
                    </button>
                  )}
                  {canDelete && <DeleteButton kind="agency" id={a.id} name={a.name} />}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {showForm && (
        <div className="modal-backdrop" onClick={() => setShowForm(false)}>
          <div className="modal-card" style={{ maxWidth: 560 }} onClick={(e) => e.stopPropagation()}>
            <header className="modal-head">
              <div><h3>{editing ? `Modifier ${editing.code}` : "Nouvelle agence"}</h3><p>Site opérationnel rattaché à la société.</p></div>
              <button className="icon-btn" onClick={() => setShowForm(false)} aria-label="Fermer"><X size={16} /></button>
            </header>
            <div className="modal-body">
              <div className="form-grid-2">
                <label className="field"><span>Nom</span><input style={inputStyle} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Agence A — Bacongo" /></label>
                <label className="field"><span>Code</span><input style={inputStyle} value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })} placeholder="AGA" maxLength={10} /></label>
                <label className="field"><span>Type</span>
                  <select style={inputStyle} value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value as typeof form.type })}>
                    {TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
                  </select>
                </label>
                <label className="field"><span>Téléphone</span><input style={inputStyle} value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} placeholder="+242 …" /></label>
                <label className="field"><span>Agence mère</span>
                  <select style={inputStyle} value={form.parentId} onChange={(e) => setForm({ ...form, parentId: e.target.value })}>
                    <option value="">— Aucune (site racine) —</option>
                    {agencyOptions.filter((o) => o.id !== editing?.id).map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
                  </select>
                </label>
                <label className="field"><span>Responsable <small style={{ color: "var(--faint)" }}>(facultatif)</small></span>
                  <select style={inputStyle} value={form.managerId} onChange={(e) => setForm({ ...form, managerId: e.target.value })}>
                    <option value="">— Non assigné —</option>
                    {userOptions.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
                  </select>
                </label>
              </div>
              <div className="field">
                <span>Rattacher des utilisateurs existants <small style={{ color: "var(--faint)" }}>(facultatif — vous pourrez le faire plus tard depuis la fiche utilisateur)</small></span>
                {teamOptions.length === 0 ? (
                  <p style={{ margin: "4px 0 0", fontSize: 12, color: "var(--muted)" }}>Aucun utilisateur pour l’instant : créez l’agence d’abord, les comptes employés pourront ensuite y être rattachés.</p>
                ) : (
                  <div style={{ maxHeight: 130, overflowY: "auto", border: "1px solid var(--line)", borderRadius: 9, padding: "4px 10px" }}>
                    {teamOptions.map((o) => (
                      <label key={o.id} style={{ display: "flex", alignItems: "center", gap: 8, padding: "5px 0", fontSize: 12.5 }}>
                        <input type="checkbox" checked={team.includes(o.id)} onChange={() => setTeam((t) => t.includes(o.id) ? t.filter((x) => x !== o.id) : [...t, o.id])} />
                        {o.label}
                      </label>
                    ))}
                  </div>
                )}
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
