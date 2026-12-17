"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Plus, ShieldCheck, Users } from "lucide-react";
import { UsersTable } from "./users-table";
import { UserSheet } from "./user-sheet";
import { RolesPanel } from "./roles-panel";
import { PostFeatures } from "./profile-picker";
import { postLabel } from "./labels";
import type { AdminPerms, AgencyOption, RoleRow, UserRow } from "./types";

const TABS = [
  { key: "users", label: "Utilisateurs", icon: Users },
  { key: "posts", label: "Postes et fonctionnalités", icon: ShieldCheck },
] as const;
type TabKey = (typeof TABS)[number]["key"];

/** Utilisateurs : on donne un poste, les fonctionnalités suivent. */
export function UtilisateursTabs(props: {
  currentUserId: string;
  users: UserRow[];
  roles: RoleRow[];
  agencies: AgencyOption[];
  perms: AdminPerms;
  /** Compte administrateur (réservé à l'administrateur principal). */
  adminAccount?: { isPrincipal: boolean; roleId: string; holders: UserRow[] };
}) {
  const router = useRouter();
  const [tab, setTab] = useState<TabKey>("users");
  // undefined = fermé · user null = création (poste éventuellement présélectionné)
  const [sheet, setSheet] = useState<{ user: UserRow | null; roleId?: string } | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const canCreate = props.perms.canCreate || props.perms.canEdit;

  function onChanged() {
    setError(null);
    router.refresh();
  }

  return (
    <div className="page-stack erp-home" style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <header className="page-head erp-home-head">
        <div>
          <span className="eyebrow">Administration · utilisateurs</span>
          <h1>Utilisateurs</h1>
          <p>Donnez un poste à chaque utilisateur : ses fonctionnalités sont attribuées automatiquement.</p>
        </div>
      </header>

      {error && <p className="form-error">{error}</p>}

      {props.adminAccount && (
        <article className="card" style={{ padding: "14px 16px", display: "flex", gap: 14, alignItems: "center", flexWrap: "wrap" }}>
          <div style={{ flex: "1 1 320px" }}>
            <b style={{ fontSize: 14 }}>Administrateur secondaire</b>
            <p style={{ margin: "4px 0 0", fontSize: 12, color: "var(--muted)" }}>
              {props.adminAccount.isPrincipal
                ? "Il travaille sur toute l'entreprise (ventes, achats, stock, trésorerie, comptabilité, rapports) sans accès aux menus Configuration, Paramètres et Base de données, ni à la zone de danger. Pour un compte existant : ouvrez-le et choisissez le poste « Administrateur secondaire »."
                : "Votre compte n'est pas « administrateur principal » et l'entreprise n'en a pas encore : ouvrez-le depuis l'espace superadmin (fiche de l'entreprise) pour réserver les agences et la zone de danger."}
            </p>
          </div>
          {props.adminAccount.holders.map((holder) => (
            <button key={holder.id} className="btn btn-secondary btn-sm" onClick={() => setSheet({ user: holder })}>
              {holder.name} — modifier
            </button>
          ))}
          {props.adminAccount.isPrincipal && canCreate && (
            <button className="btn btn-primary" onClick={() => setSheet({ user: null, roleId: props.adminAccount!.roleId })}>
              <Plus size={14} /> Créer un administrateur secondaire
            </button>
          )}
        </article>
      )}

      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
        {TABS.map((t) => (
          <button key={t.key} onClick={() => setTab(t.key)} className={`btn btn-sm ${tab === t.key ? "btn-primary" : "btn-secondary"}`}>
            <t.icon size={14} /> {t.label}
          </button>
        ))}
      </div>

      {tab === "users" && (
        <UsersTable
          users={props.users}
          roles={props.roles}
          perms={props.perms}
          currentUserId={props.currentUserId}
          onOpen={(u) => setSheet({ user: u })}
          onChanged={onChanged}
          onError={setError}
        />
      )}

      {tab === "posts" && (
        <>
          <section className="grid" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(300px, 1fr))", alignItems: "start" }}>
            {props.roles.map((r) => {
              const members = props.users.filter((u) => u.roleId === r.id);
              return (
                <article key={r.id} className="card" style={{ padding: "14px 16px", display: "flex", flexDirection: "column", gap: 10 }}>
                  <div>
                    <b style={{ fontSize: 14 }}>{postLabel(r.name)}</b>
                    <span className="cell-muted" style={{ fontSize: 11, marginLeft: 8 }}>{r.scope === "COMPANY" ? "Siège" : "Agence"}</span>
                    {r.description && <p style={{ margin: "4px 0 0", fontSize: 11.5, color: "var(--muted)" }}>{r.description}</p>}
                  </div>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                    {members.map((u) => (
                      <button key={u.id} className="btn btn-secondary btn-sm" onClick={() => setSheet({ user: u })}>{u.name}</button>
                    ))}
                    {members.length === 0 && <small className="cell-muted">Aucun utilisateur</small>}
                    {canCreate && (
                      <button className="btn btn-primary btn-sm" onClick={() => setSheet({ user: null, roleId: r.id })} title={`Ajouter un utilisateur au poste ${r.name}`}>
                        <Plus size={13} /> Ajouter
                      </button>
                    )}
                  </div>
                  <PostFeatures role={r} />
                </article>
              );
            })}
          </section>

          <details>
            <summary style={{ cursor: "pointer", fontSize: 12.5, color: "var(--faint)" }}>Créer ou modifier un poste (avancé)</summary>
            <div style={{ marginTop: 10 }}><RolesPanel roles={props.roles} perms={props.perms} /></div>
          </details>
        </>
      )}

      {sheet !== undefined && (
        <UserSheet
          user={sheet.user}
          presetRoleId={sheet.roleId}
          roles={props.roles}
          agencies={props.agencies}
          perms={props.perms}
          currentUserId={props.currentUserId}
          onClose={() => setSheet(undefined)}
          onChanged={onChanged}
        />
      )}
    </div>
  );
}
