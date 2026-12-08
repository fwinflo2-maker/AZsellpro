"use client";

import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Building2, Download, KeyRound, ScrollText, ShieldCheck,
  UserCog, Users, Power,
} from "lucide-react";
import { toggleAgencyAction } from "../actions";
import { UsersTable } from "./users-table";
import { UserSheet } from "./user-sheet";
import { RolesPanel } from "./roles-panel";
import { ACTION_LABEL } from "./labels";
import type {
  AdminPerms, AgencyRow, AuditLogRow, RoleRow, SensitiveRow, UserRow,
} from "./types";

const TYPE_TONE: Record<string, string> = {
  AGENCE: "blue", DEPOT: "amber", POINT_OF_SALE: "teal",
};

const inputStyle = {
  padding: "9px 11px", borderRadius: 9, border: "1px solid var(--line)",
  background: "var(--surface)", font: "inherit", fontSize: 13, color: "var(--ink)",
} as const;
const selectStyle = { ...inputStyle, width: "auto", minWidth: 150 } as const;

const TABS = [
  { key: "users", label: "Utilisateurs", icon: Users },
  { key: "roles", label: "Profils", icon: ShieldCheck },
  { key: "agencies", label: "Agences et dépôts", icon: Building2 },
  { key: "audit", label: "Journal d'audit", icon: ScrollText },
] as const;
type TabKey = (typeof TABS)[number]["key"];

/**
 * Onglet principal « Utilisateurs et droits » : KPIs, tableau des comptes,
 * fiche utilisateur (sheet), profils, agences/dépôts et journal d'audit.
 */
export function UtilisateursTabs(props: {
  currentUserId: string;
  kpis: { active: number; disabled: number; loginsToday: number };
  users: UserRow[];
  roles: RoleRow[];
  agenciesActive: { id: string; code: string; name: string }[];
  agencies: AgencyRow[];
  sensitive: SensitiveRow[];
  auditLogs: AuditLogRow[];
  perms: AdminPerms;
}) {
  const router = useRouter();
  const [tab, setTab] = useState<TabKey>("users");
  // undefined = fermé · null = création · UserRow = édition
  const [sheet, setSheet] = useState<UserRow | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function onChanged() {
    setError(null);
    router.refresh();
  }

  return (
    <div className="page-stack erp-home" style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      {/* En-tête */}
      <header className="page-head erp-home-head">
        <div>
          <span className="eyebrow">Administration · utilisateurs</span>
          <h1>Utilisateurs et droits</h1>
          <p>Comptes, rattachements multi-agences, profils et journal d&apos;audit.</p>
        </div>
      </header>

      {error && <p className="form-error">{error}</p>}

      {/* KPIs */}
      <section className="grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))" }}>
        {[
          { label: "Utilisateurs actifs", value: props.kpis.active, tone: "var(--green)", icon: UserCog },
          { label: "Comptes désactivés", value: props.kpis.disabled, tone: "var(--red, #e5484d)", icon: Power },
          { label: "Connexions du jour", value: props.kpis.loginsToday, tone: "var(--accent, #4f46e5)", icon: KeyRound },
          { label: "Dernière sauvegarde", value: "Non planifiée", tone: "var(--orange, #f59f00)", icon: Download },
        ].map((k) => (
          <article className="card" key={k.label} style={{ padding: "16px 18px" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
              <small style={{ color: "var(--muted)", fontSize: 11.5 }}>{k.label}</small>
              <k.icon size={15} style={{ color: k.tone }} />
            </div>
            <div className="num" style={{ fontSize: 22, fontWeight: 700, marginTop: 4, color: k.tone }}>{k.value}</div>
          </article>
        ))}
      </section>

      {/* Onglets */}
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
        {TABS.map((t) => (
          <button
            key={t.key}
            onClick={() => setTab(t.key)}
            className={`btn btn-sm ${tab === t.key ? "btn-primary" : "btn-secondary"}`}
          >
            <t.icon size={14} /> {t.label}
          </button>
        ))}
      </div>

      {/* ═══ Utilisateurs ═══ */}
      {tab === "users" && (
        <>
          <UsersTable
            users={props.users}
            roles={props.roles}
            agencies={props.agenciesActive}
            perms={props.perms}
            currentUserId={props.currentUserId}
            onOpen={(u) => setSheet(u ?? null)}
            onChanged={onChanged}
            onError={setError}
          />

          {/* Dernières actions sensibles */}
          <article className="card">
            <header className="card-head">
              <div>
                <h2>Dernières actions sensibles</h2>
                <p>Créations, modifications, suspensions et échecs de connexion.</p>
              </div>
            </header>
            <div className="table-wrap">
              <table className="tbl">
                <thead>
                  <tr><th>Utilisateur</th><th>Action</th><th>Détail</th><th>Agence</th><th>Date</th></tr>
                </thead>
                <tbody>
                  {props.sensitive.map((s) => (
                    <tr key={s.id}>
                      <td className="cell-strong" style={{ fontSize: 12.5 }}>{s.user}</td>
                      <td>
                        <span className={`pill ${s.action === "login_failed" || s.action === "delete" || s.action === "suspend" ? "red" : "gray"}`}>
                          <i />{ACTION_LABEL[s.action] ?? s.action}
                        </span>
                      </td>
                      <td className="cell-muted" style={{ fontSize: 12 }}>{s.detail}</td>
                      <td className="cell-muted">{s.agency}</td>
                      <td className="cell-muted num" style={{ fontSize: 12 }}>{s.at}</td>
                    </tr>
                  ))}
                  {props.sensitive.length === 0 && (
                    <tr><td colSpan={5} style={{ textAlign: "center", padding: 20, color: "var(--muted)" }}>Aucune action sensible enregistrée.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </article>
        </>
      )}

      {/* ═══ Profils ═══ */}
      {tab === "roles" && <RolesPanel roles={props.roles} perms={props.perms} />}

      {/* ═══ Agences et dépôts ═══ */}
      {tab === "agencies" && (
        <AgenciesPanel agencies={props.agencies} perms={props.perms} onChanged={onChanged} onError={setError} pending={pending} startTransition={startTransition} />
      )}

      {/* ═══ Journal d'audit ═══ */}
      {tab === "audit" && <AuditPanel logs={props.auditLogs} />}

      {/* ═══ Fiche utilisateur ═══ */}
      {sheet !== undefined && (
        <UserSheet
          user={sheet}
          roles={props.roles}
          agencies={props.agenciesActive}
          perms={props.perms}
          currentUserId={props.currentUserId}
          onClose={() => setSheet(undefined)}
          onChanged={onChanged}
        />
      )}
    </div>
  );
}

// ─── Agences et dépôts ──────────────────────────────────────────────────────

function AgenciesPanel({ agencies, perms, onChanged, onError, pending, startTransition }: {
  agencies: AgencyRow[];
  perms: AdminPerms;
  onChanged: () => void;
  onError: (msg: string | null) => void;
  pending: boolean;
  startTransition: (fn: () => void) => void;
}) {
  function toggle(a: AgencyRow) {
    const action = a.isActive ? "désactiver" : "réactiver";
    if (!window.confirm(`Confirmer : ${action} ${a.name} (${a.code}) ?`)) return;
    onError(null);
    startTransition(async () => {
      const res = await toggleAgencyAction(a.id, !a.isActive);
      if (!res.ok) onError(res.error ?? "Erreur.");
      onChanged();
    });
  }

  return (
    <article className="card">
      <header className="card-head">
        <div>
          <h2>Agences et dépôts</h2>
          <p>{agencies.length} site(s) — la création et la modification se font depuis la page dédiée.</p>
        </div>
        <Link href="/administration/agences" className="btn btn-secondary btn-sm">Gérer les agences</Link>
      </header>
      <div className="table-wrap">
        <table className="tbl">
          <thead>
            <tr><th>Site</th><th>Type</th><th>Contact</th><th className="num">Utilisateurs</th><th className="num">Caisses</th><th className="num">Documents</th><th>Statut</th><th /></tr>
          </thead>
          <tbody>
            {agencies.map((a) => (
              <tr key={a.id} style={{ opacity: a.isActive ? 1 : 0.55 }}>
                <td>
                  <div className="cell-strong">{a.code}</div>
                  <div className="cell-muted" style={{ fontSize: 11 }}>{a.name}{a.address ? ` — ${a.address}` : ""}</div>
                </td>
                <td><span className={`pill ${TYPE_TONE[a.type] ?? "gray"}`}><i />{a.typeLabel}</span></td>
                <td className="cell-muted" style={{ fontSize: 12 }}>{a.phone || "—"}</td>
                <td className="num">{a.users}</td>
                <td className="num">{a.caisses}</td>
                <td className="num">{a.documents}</td>
                <td><span className={`pill ${a.isActive ? "green" : "red"}`}><i />{a.isActive ? "Actif" : "Inactif"}</span></td>
                <td style={{ textAlign: "right" }}>
                  {(perms.canEdit || perms.canDelete) && (
                    <button className="icon-btn" title={a.isActive ? "Désactiver" : "Réactiver"} disabled={pending}
                      onClick={() => toggle(a)} style={{ color: a.isActive ? "var(--red)" : "var(--green)" }}>
                      <Power size={14} />
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </article>
  );
}

// ─── Journal d'audit ────────────────────────────────────────────────────────

function AuditPanel({ logs }: { logs: AuditLogRow[] }) {
  const [query, setQuery] = useState("");
  const [fAction, setFAction] = useState("");

  const actions = useMemo(
    () => [...new Set(logs.map((l) => l.action))].sort(),
    [logs],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return logs.filter((l) => {
      if (fAction && l.action !== fAction) return false;
      if (q && !(`${l.user} ${l.action} ${l.entity} ${l.detail} ${l.agency}`.toLowerCase().includes(q))) return false;
      return true;
    });
  }, [logs, query, fAction]);

  function exportCsv() {
    const header = ["Date", "Utilisateur", "Agence", "Action", "Entité", "Détail"];
    const rows = filtered.map((l) => [l.date, l.user, l.agency, l.action, l.entity, l.detail]);
    const csv = [header, ...rows].map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(";")).join("\r\n");
    const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `journal-audit-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  return (
    <article className="card">
      <header className="card-head">
        <div>
          <h2>Journal d&apos;audit</h2>
          <p>{filtered.length} événement(s) — {logs.length} le plus récent(s) affiché(s) sur la période chargée.</p>
        </div>
        <button className="btn btn-secondary btn-sm" onClick={exportCsv} disabled={!filtered.length}>
          <Download size={14} /> Exporter
        </button>
      </header>
      <div style={{ display: "flex", gap: 10, padding: "0 16px 12px", flexWrap: "wrap", alignItems: "center" }}>
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Rechercher utilisateur, action, détail…"
          style={{ ...inputStyle, flex: "1 1 240px", maxWidth: 380 }} />
        <select value={fAction} onChange={(e) => setFAction(e.target.value)} style={selectStyle}>
          <option value="">Toutes les actions</option>
          {actions.map((a) => <option key={a} value={a}>{ACTION_LABEL[a] ?? a}</option>)}
        </select>
      </div>
      <div className="table-wrap" style={{ maxHeight: 520, overflowY: "auto" }}>
        <table className="tbl">
          <thead>
            <tr><th>Date</th><th>Utilisateur</th><th>Action</th><th>Entité</th><th>Détail</th><th>Agence</th></tr>
          </thead>
          <tbody>
            {filtered.map((l) => (
              <tr key={l.id}>
                <td className="cell-muted num" style={{ fontSize: 11.5, whiteSpace: "nowrap" }}>{l.date}</td>
                <td className="cell-strong" style={{ fontSize: 12.5 }}>{l.user}</td>
                <td><span className="pill gray" style={{ fontSize: 10.5 }}><i />{ACTION_LABEL[l.action] ?? l.action}</span></td>
                <td className="cell-muted" style={{ fontSize: 11.5 }}>{l.entity}</td>
                <td className="cell-muted" style={{ fontSize: 12, maxWidth: 320, overflow: "hidden", textOverflow: "ellipsis" }}>{l.detail || "—"}</td>
                <td className="cell-muted">{l.agency}</td>
              </tr>
            ))}
            {filtered.length === 0 && (
              <tr><td colSpan={6} style={{ textAlign: "center", padding: 28, color: "var(--muted)" }}>Aucun événement ne correspond aux filtres.</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </article>
  );
}
