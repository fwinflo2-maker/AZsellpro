"use client";

import { UserAvatar } from "@/components/user-avatar";
import { useMemo, useState, useTransition } from "react";
import { ChevronLeft, ChevronRight, Download, KeyRound, Pencil, Plus, Power, Search, Trash2 } from "lucide-react";
import { deleteUserAction, toggleUserAction } from "../actions";
import { SCOPE_LABEL } from "./labels";
import type { AdminPerms, AgencyOption, RoleRow, UserRow } from "./types";

const PAGE_SIZE = 8;

const inputStyle = {
  padding: "9px 11px", borderRadius: 9, border: "1px solid var(--line)",
  background: "var(--surface)", font: "inherit", fontSize: 13, color: "var(--ink)",
} as const;
const selectStyle = { ...inputStyle, width: "auto", minWidth: 140 } as const;

export function UsersTable({
  users,
  roles,
  agencies,
  perms,
  currentUserId,
  onOpen,
  onChanged,
  onError,
}: {
  users: UserRow[];
  roles: RoleRow[];
  agencies: AgencyOption[];
  perms: AdminPerms;
  currentUserId: string;
  onOpen: (u: UserRow | null) => void;
  onChanged: () => void;
  onError: (msg: string | null) => void;
}) {
  const [query, setQuery] = useState("");
  const [fRole, setFRole] = useState("");
  const [fAgency, setFAgency] = useState("");
  const [fStatus, setFStatus] = useState("");
  const [page, setPage] = useState(0);
  const [pending, startTransition] = useTransition();

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return users.filter((u) => {
      if (q && !(`${u.name} ${u.email}`.toLowerCase().includes(q))) return false;
      if (fRole && !u.agencies.some((a) => a.roleId === fRole) && u.roleId !== fRole) return false;
      if (fAgency && !u.agencies.some((a) => a.id === fAgency)) return false;
      if (fStatus === "active" && !u.isActive) return false;
      if (fStatus === "disabled" && u.isActive) return false;
      return true;
    });
  }, [users, query, fRole, fAgency, fStatus]);

  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, pageCount - 1);
  const pageRows = filtered.slice(safePage * PAGE_SIZE, safePage * PAGE_SIZE + PAGE_SIZE);

  function toggleStatus(u: UserRow) {
    const action = u.isActive ? "désactiver" : "réactiver";
    if (!window.confirm(`Confirmer : ${action} le compte de ${u.name} (${u.email}) ?`)) return;
    onError(null);
    startTransition(async () => {
      const res = await toggleUserAction(u.id, !u.isActive);
      if (!res.ok) onError(res.error ?? "Erreur.");
      onChanged();
    });
  }

  function removeUser(u: UserRow) {
    if (!window.confirm(`Supprimer DÉFINITIVEMENT l'employé ${u.name} (${u.email}) ?\n\nCette action est irréversible.`)) return;
    onError(null);
    startTransition(async () => {
      const res = await deleteUserAction(u.id);
      if (!res.ok) onError(res.error ?? "Erreur.");
      onChanged();
    });
  }

  function exportCsv() {
    const header = ["Nom", "Email", "Profil principal", "Périmètre", "Agences", "Profils par agence", "Dernière connexion", "Statut"];
    const rows = filtered.map((u) => [
      u.name, u.email, u.roleName, SCOPE_LABEL[u.roleScope] ?? u.roleScope,
      u.agencies.map((a) => a.code).join(" ") || "Toutes",
      u.agencies.filter((a) => a.roleId).map((a) => `${a.code}:${a.roleName}`).join(" ") || "—",
      u.lastLoginAt ?? "jamais", u.isActive ? "Actif" : "Désactivé",
    ]);
    const csv = [header, ...rows].map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(";")).join("\r\n");
    const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `utilisateurs-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  return (
    <article className="card">
      <header className="card-head">
        <div>
          <h2>Utilisateurs et droits</h2>
          <p>{filtered.length} compte(s) — cliquez sur une ligne pour gérer le profil et les droits.</p>
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          {perms.canExport && (
            <button className="btn btn-secondary btn-sm" onClick={exportCsv}><Download size={14} /> Exporter</button>
          )}
          {(perms.canEdit || perms.canCreate) && (
            <button className="btn btn-primary btn-sm" onClick={() => onOpen(null)}>
              <Plus size={14} /> Nouvel utilisateur
            </button>
          )}
        </div>
      </header>

      {/* Filtres */}
      <div style={{ display: "flex", gap: 10, padding: "0 16px 12px", flexWrap: "wrap", alignItems: "center" }}>
        <div style={{ position: "relative", flex: "1 1 220px", maxWidth: 340 }}>
          <Search size={14} style={{ position: "absolute", left: 11, top: "50%", transform: "translateY(-50%)", color: "var(--faint)" }} />
          <input value={query} onChange={(e) => { setQuery(e.target.value); setPage(0); }} placeholder="Rechercher nom, email…"
            style={{ ...inputStyle, paddingLeft: 32 }} />
        </div>
        <select value={fRole} onChange={(e) => { setFRole(e.target.value); setPage(0); }} style={selectStyle}>
          <option value="">Tous les profils</option>
          {roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
        </select>
        <select value={fAgency} onChange={(e) => { setFAgency(e.target.value); setPage(0); }} style={selectStyle}>
          <option value="">Toutes les agences</option>
          {agencies.map((a) => <option key={a.id} value={a.id}>{a.code} — {a.name}</option>)}
        </select>
        <select value={fStatus} onChange={(e) => { setFStatus(e.target.value); setPage(0); }} style={selectStyle}>
          <option value="">Tous les statuts</option>
          <option value="active">Actifs</option>
          <option value="disabled">Désactivés</option>
        </select>
      </div>

      <div className="table-wrap">
        <table className="tbl">
          <thead>
            <tr><th>Utilisateur</th><th>Profil(s)</th><th>Agence(s)</th><th>Dernière connexion</th><th>Statut</th><th /></tr>
          </thead>
          <tbody>
            {pageRows.map((u) => (
              <tr key={u.id} onClick={() => onOpen(u)} style={{ cursor: "pointer", opacity: u.isActive ? 1 : 0.55 }}>

                <td>
                  <div style={{ display: "flex", gap: 9, alignItems: "center" }}>
                    <UserAvatar name={u.name} src={u.avatar} size={30} />
                    <div>
                      <div className="cell-strong">{u.name}</div>
                      <div className="cell-muted" style={{ fontSize: 11 }}>{u.email}</div>
                    </div>
                  </div>
                </td>
                <td>
                  <span className="pill blue"><i />{u.roleName}</span>
                  <span className="cell-muted" style={{ fontSize: 10.5, marginLeft: 6 }}>{SCOPE_LABEL[u.roleScope]}</span>
                  {u.agencies.some((a) => a.roleId) && (
                    <div className="cell-muted" style={{ fontSize: 10, marginTop: 2 }}>
                      + profil spécifique sur {u.agencies.filter((a) => a.roleId).length} agence(s)
                    </div>
                  )}
                </td>
                <td>
                  {u.agencies.length === 0 ? (
                    <span className="pill gray"><i />Toutes</span>
                  ) : (
                    <span style={{ display: "inline-flex", gap: 4, flexWrap: "wrap" }}>
                      {u.agencies.map((a) => (
                        <span key={a.id} className="pill gray" style={{ fontSize: 10.5 }}><i />{a.code}</span>
                      ))}
                    </span>
                  )}
                </td>
                <td className="cell-muted num">{u.lastLoginAt ?? "jamais"}</td>
                <td>
                  <span className={`pill ${u.isActive ? "green" : "red"}`}><i />{u.isActive ? "Actif" : "Désactivé"}</span>
                  {u.mustChangePassword && <span className="pill amber" style={{ marginLeft: 4 }}><i />MDP à changer</span>}
                </td>
                <td style={{ textAlign: "right", whiteSpace: "nowrap" }} onClick={(e) => e.stopPropagation()}>
                  {(perms.canEdit || perms.canDelete) && (
                    <>
                      {perms.canEdit && (
                        <button className="icon-btn" title="Modifier" onClick={() => onOpen(u)} disabled={pending}>
                          <Pencil size={14} />
                        </button>
                      )}
                      {perms.canEdit && (
                        <button className="icon-btn" title="Réinitialiser le mot de passe" onClick={() => onOpen(u)} disabled={pending}>
                          <KeyRound size={14} />
                        </button>
                      )}
                      {(perms.canEdit || perms.canDelete) && u.id !== currentUserId && (
                        <button className="icon-btn" title={u.isActive ? "Désactiver" : "Réactiver"} disabled={pending}
                          onClick={() => toggleStatus(u)} style={{ color: u.isActive ? "var(--red)" : "var(--green)" }}>
                          <Power size={14} />
                        </button>
                      )}
                      {perms.canDelete && u.id !== currentUserId && (
                        <button className="icon-btn" title="Supprimer définitivement" disabled={pending}
                          onClick={() => removeUser(u)} style={{ color: "var(--red)" }}>
                          <Trash2 size={14} />
                        </button>
                      )}
                    </>
                  )}
                </td>
              </tr>
            ))}
            {pageRows.length === 0 && (
              <tr><td colSpan={6} style={{ textAlign: "center", padding: 28, color: "var(--muted)" }}>Aucun utilisateur ne correspond aux filtres.</td></tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Pagination */}
      {filtered.length > PAGE_SIZE && (
        <div className="tbl-foot" style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <span>{filtered.length} utilisateur(s) — page {safePage + 1} / {pageCount}</span>
          <span style={{ display: "flex", gap: 8 }}>
            <button className="btn btn-secondary btn-sm" disabled={safePage === 0} onClick={() => setPage(safePage - 1)}>
              <ChevronLeft size={14} /> Précédent
            </button>
            <button className="btn btn-secondary btn-sm" disabled={safePage >= pageCount - 1} onClick={() => setPage(safePage + 1)}>
              Suivant <ChevronRight size={14} />
            </button>
          </span>
        </div>
      )}
    </article>
  );
}
