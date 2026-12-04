"use client";

import { useMemo, useState } from "react";
import { Download, History } from "lucide-react";

interface LogRow {
  id: string;
  date: string;
  userId: string;
  user: string;
  agency: string;
  action: string;
  entity: string;
  entityId: string;
  detail: string;
  ip: string;
}

const ACTION_PILL: Record<string, string> = {
  create: "green", login: "blue", update: "blue", validate: "teal",
  delete: "red", suspend: "red", deactivate: "amber", reactivate: "green",
  login_failed: "red", close: "violet", reopen: "violet",
  revoke_session: "amber", revoke_sessions: "amber", update_sensitive: "red",
};

export function JournalClient({ logs, users, chain, canExport }: {
  logs: LogRow[];
  users: { id: string; label: string }[];
  chain: { ok: boolean; checked: number; brokenId: string | null };
  canExport: boolean;
}) {
  const [actionFilter, setActionFilter] = useState("ALL");
  const [entityFilter, setEntityFilter] = useState("ALL");
  const [userFilter, setUserFilter] = useState("ALL");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [entityIdFilter, setEntityIdFilter] = useState("");
  const [search, setSearch] = useState("");

  const actions = useMemo(() => [...new Set(logs.map((l) => l.action))].sort(), [logs]);
  const entities = useMemo(() => [...new Set(logs.map((l) => l.entity))].sort(), [logs]);

  const filtered = useMemo(() => logs.filter((l) => {
    if (actionFilter !== "ALL" && l.action !== actionFilter) return false;
    if (entityFilter !== "ALL" && l.entity !== entityFilter) return false;
    if (userFilter !== "ALL" && l.userId !== userFilter) return false;
    if (dateFrom && l.date.slice(0, 10) < dateFrom) return false;
    if (dateTo && l.date.slice(0, 10) > dateTo) return false;
    if (entityIdFilter && l.entityId !== entityIdFilter) return false;
    if (search && !`${l.user} ${l.detail} ${l.entityId} ${l.ip}`.toLowerCase().includes(search.toLowerCase())) return false;
    return true;
  }), [logs, actionFilter, entityFilter, userFilter, dateFrom, dateTo, entityIdFilter, search]);

  function chronology(entity: string, entityId: string) {
    setEntityFilter(entity);
    setEntityIdFilter(entityId);
    setSearch("");
  }

  function exportCsv() {
    const header = "Date;Utilisateur;Agence;Action;Entité;ID;IP;Détail";
    const rows = filtered.map((l) => [l.date, l.user, l.agency, l.action, l.entity, l.entityId, l.ip, `"${l.detail.replace(/"/g, '""')}"`].join(";"));
    const blob = new Blob(["\uFEFF" + [header, ...rows].join("\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = `audit-${new Date().toISOString().slice(0, 10)}.csv`; a.click();
    URL.revokeObjectURL(url);
  }

  const selectStyle = { padding: "8px 11px", borderRadius: 9, border: "1px solid var(--line)", font: "inherit", fontSize: 12.5, color: "var(--ink)", background: "var(--surface)" };
  const hasDocFilter = !!entityIdFilter;

  return (
    <section className="card">
      <header className="card-head">
        <div>
          <h2>Journal d’audit</h2>
          <p>
            Traçabilité complète : qui a fait quoi, quand, depuis où. {filtered.length} entrée(s) affichée(s).
            {" "}
            <span className={`pill ${chain.ok ? "green" : "red"}`} title={chain.brokenId ? `Entrée altérée : ${chain.brokenId}` : `${chain.checked} entrée(s) chaînée(s) vérifiée(s)`}>
              <i />{chain.ok ? `Chaîne intègre (${chain.checked})` : "Altération détectée"}
            </span>
          </p>
        </div>
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <input placeholder="Rechercher…" value={search} onChange={(e) => setSearch(e.target.value)} style={{ ...selectStyle, minWidth: 150 }} />
          <select value={userFilter} onChange={(e) => setUserFilter(e.target.value)} style={selectStyle}>
            <option value="ALL">Tous utilisateurs</option>
            {users.map((u) => <option key={u.id} value={u.id}>{u.label}</option>)}
          </select>
          <select value={actionFilter} onChange={(e) => setActionFilter(e.target.value)} style={selectStyle}>
            <option value="ALL">Toutes actions</option>
            {actions.map((a) => <option key={a} value={a}>{a}</option>)}
          </select>
          <select value={entityFilter} onChange={(e) => { setEntityFilter(e.target.value); setEntityIdFilter(""); }} style={selectStyle}>
            <option value="ALL">Toutes entités</option>
            {entities.map((en) => <option key={en} value={en}>{en}</option>)}
          </select>
          <input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} style={selectStyle} title="Du" />
          <input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} style={selectStyle} title="Au" />
          {hasDocFilter && (
            <button className="btn btn-secondary btn-sm" onClick={() => setEntityIdFilter("")}>
              Document filtré ✕
            </button>
          )}
          {canExport && <button className="btn btn-secondary btn-sm" onClick={exportCsv}><Download size={14} /> Export CSV</button>}
        </div>
      </header>

      <div className="table-wrap">
        <table className="tbl">
          <thead>
            <tr><th>Date</th><th>Utilisateur</th><th>Action</th><th>Entité</th><th>Détail</th><th>IP</th><th /></tr>
          </thead>
          <tbody>
            {filtered.map((l) => (
              <tr key={l.id}>
                <td className="cell-muted num" style={{ whiteSpace: "nowrap" }}>{l.date}</td>
                <td className="cell-strong" style={{ whiteSpace: "nowrap" }}>{l.user}</td>
                <td><span className={`pill ${ACTION_PILL[l.action] ?? "gray"}`}><i />{l.action}</span></td>
                <td className="cell-muted">{l.entity}{l.entityId ? <span className="num" style={{ fontSize: 10.5 }}> · {l.entityId.slice(-6)}</span> : null}</td>
                <td className="cell-muted" style={{ whiteSpace: "normal", maxWidth: 380 }}>{l.detail || "—"}</td>
                <td className="cell-muted num" style={{ fontSize: 11 }}>{l.ip || "—"}</td>
                <td style={{ textAlign: "right" }}>
                  {l.entityId && (
                    <button className="icon-btn" title="Chronologie du document" onClick={() => chronology(l.entity, l.entityId)}>
                      <History size={14} />
                    </button>
                  )}
                </td>
              </tr>
            ))}
            {filtered.length === 0 && (
              <tr><td colSpan={7} style={{ textAlign: "center", padding: 24, color: "var(--muted)" }}>Aucune entrée ne correspond aux filtres.</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
