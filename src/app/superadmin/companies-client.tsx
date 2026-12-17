"use client";

import { GodModeButton } from "./god-mode-button";
import Link from "next/link";
import { useState, useTransition, type CSSProperties } from "react";
import { CalendarClock, Copy, Eye, KeyRound, Pencil, Power, Trash2, X } from "lucide-react";
import { deleteCompanyAction, regenerateAdminPasswordAction, saveSubscriptionAction, toggleCompanyAction, updateCompanyAction } from "./actions";
import { PLANS } from "@/lib/subscription";
import type { CompanyOverview as CompanyRow } from "@/lib/superadmin-overview";
import { Spinner } from "@/components/spinner";

export type CompanyFilter = "toutes" | "actives" | "configurer" | "inactives" | "abonnement" | "suspendues";

const FILTERS: { key: CompanyFilter; label: string; match: (c: CompanyRow) => boolean }[] = [
  { key: "toutes", label: "Toutes", match: () => true },
  { key: "actives", label: "Actives", match: (c) => c.isActive },
  { key: "configurer", label: "À configurer", match: (c) => c.setupPending },
  { key: "inactives", label: "Sans connexion 30 j", match: (c) => c.idle },
  { key: "abonnement", label: "Abonnement à renouveler", match: (c) => c.subscriptionState === "soon" || c.subscriptionState === "expired" },
  { key: "suspendues", label: "Suspendues", match: (c) => !c.isActive },
];

const frDate = (d: string) => (d ? d.split("-").reverse().join("/") : "—");

const inputStyle: CSSProperties = {
  width: "100%", padding: "9px 11px", borderRadius: 9, border: "1px solid var(--line)",
  background: "var(--surface)", font: "inherit", fontSize: 13, color: "var(--ink)",
};

export function SuperadminCompanies({ companies, initialFilter }: { companies: CompanyRow[]; initialFilter: CompanyFilter }) {
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<CompanyFilter>(initialFilter);
  const match = FILTERS.find((f) => f.key === filter)?.match ?? (() => true);
  const shown = companies.filter((c) => match(c) && `${c.name} ${c.email} ${c.phone} ${c.taxId} ${c.adminName} ${c.adminLogin}`.toLowerCase().includes(query.trim().toLowerCase()));
  const [subscribing, setSubscribing] = useState<CompanyRow | null>(null);
  const [sub, setSub] = useState({ plan: "", expiresAt: "", note: "" });
  const [credentials, setCredentials] = useState<{ company: string; login: string; password: string } | null>(null);
  const [editing, setEditing] = useState<CompanyRow | null>(null);
  const [deleting, setDeleting] = useState<CompanyRow | null>(null);
  const [confirmName, setConfirmName] = useState("");
  const [form, setForm] = useState({ name: "", legalForm: "", taxId: "", email: "", phone: "" });

  function toggle(c: CompanyRow) {
    const ok = window.confirm(c.isActive
      ? `Désactiver l'entreprise « ${c.name} » ? Les utilisateurs perdront l'accès à l'ERP.`
      : `Réactiver l'entreprise « ${c.name} » ?`);
    if (!ok) return;
    setError(null);
    startTransition(async () => {
      const res = await toggleCompanyAction(c.id, !c.isActive);
      if (!res.ok) setError(res.error ?? "Erreur.");
    });
  }

  function newPassword(c: CompanyRow) {
    if (!window.confirm(`Générer un nouveau mot de passe pour ${c.adminName} (${c.name}) ? Ses sessions ouvertes seront fermées.`)) return;
    setError(null);
    setCredentials(null);
    startTransition(async () => {
      const res = await regenerateAdminPasswordAction(c.id);
      if (!res.ok || !res.password) return setError(res.error ?? "Erreur.");
      setCredentials({ company: c.name, login: res.login ?? c.adminLogin, password: res.password });
    });
  }

  function openSubscription(c: CompanyRow) {
    setError(null);
    setSub(c.subscription ?? { plan: "", expiresAt: "", note: "" });
    setSubscribing(c);
  }

  function saveSubscription() {
    if (!subscribing) return;
    setError(null);
    startTransition(async () => {
      const res = await saveSubscriptionAction(subscribing.id, sub);
      if (res.ok) setSubscribing(null);
      else setError(res.error ?? "Erreur.");
    });
  }

  function openEdit(c: CompanyRow) {
    setEditing(c);
    setForm({ name: c.name, legalForm: c.legalForm, taxId: c.taxId, email: c.email, phone: c.phone });
    setError(null);
  }

  function saveEdit() {
    if (!editing) return;
    setError(null);
    startTransition(async () => {
      const res = await updateCompanyAction(editing.id, form);
      if (res.ok) setEditing(null);
      else setError(res.error ?? "Erreur.");
    });
  }

  function remove(c: CompanyRow) {
    setError(null);
    setConfirmName("");
    setDeleting(c);
  }

  function confirmDelete() {
    if (!deleting) return;
    setError(null);
    startTransition(async () => {
      const res = await deleteCompanyAction(deleting.id);
      if (res.ok) {
        setDeleting(null);
        setConfirmName("");
      } else {
        setError(res.error ?? "Erreur.");
      }
    });
  }

  return (
    <section className="card">
      <header className="card-head">
        <div>
          <h2>Entreprises enregistrées</h2>
          <p>{shown.length} sur {companies.length}. Cliquez sur un nom pour gérer ses agences et ses utilisateurs.</p>
        </div>
        <input style={{ ...inputStyle, maxWidth: 260 }} type="search" placeholder="Rechercher…" aria-label="Rechercher une entreprise" value={query} onChange={(e) => setQuery(e.target.value)} />
      </header>
      <div className="sa-filters" role="group" aria-label="Filtrer les entreprises">
        {FILTERS.map((f) => (
          <button key={f.key} type="button" className={`sa-chip ${filter === f.key ? "is-active" : ""}`} aria-pressed={filter === f.key} onClick={() => setFilter(f.key)}>
            {f.label} <b>{companies.filter(f.match).length}</b>
          </button>
        ))}
      </div>
      {error && !editing && !deleting && !subscribing && <p className="form-error" style={{ margin: "0 16px 10px" }}>{error}</p>}
      {credentials && (
        <div className="sa-created" role="status" style={{ margin: "0 16px 12px" }}>
          <b>Nouveau mot de passe — {credentials.company}</b>
          <p>Affiché une seule fois. Il sera changé à la prochaine connexion.</p>
          <div className="sa-created-grid">
            <span>Identifiant</span><code>{credentials.login}</code>
            <span>Mot de passe provisoire</span>
            <code>
              {credentials.password}{" "}
              <button type="button" className="icon-btn" title="Copier" aria-label="Copier le mot de passe" onClick={() => navigator.clipboard?.writeText(credentials.password)}><Copy size={13} /></button>
            </code>
          </div>
          <button type="button" className="btn btn-secondary btn-sm" style={{ marginTop: 10 }} onClick={() => setCredentials(null)}>Fermer</button>
        </div>
      )}
      <div className="table-wrap">
        <table className="tbl">
          <thead>
            <tr>
              <th>Entreprise</th>
              <th>Administrateur</th>
              <th className="num">Agences</th>
              <th className="num">Utilisateurs</th>
              <th>Dernière connexion</th>
              <th>Abonnement</th>
              <th>Statut</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {shown.map((c) => (
              <tr key={c.id}>
                <td>
                  <Link href={`/superadmin/entreprises/${c.id}`} className="cell-strong" style={{ color: "var(--accent-strong)" }}>
                    {c.name}
                  </Link>
                  <div className="cell-muted">{[c.legalForm, c.phone, `créée le ${frDate(c.createdAt)}`].filter(Boolean).join(" · ")}</div>
                </td>
                <td>
                  {c.adminName || "—"}
                  <div className="cell-muted">{c.adminLogin}</div>
                </td>
                <td className="num">
                  {c.agenciesActive}<span className="cell-muted">/{c.agencies}</span>
                </td>
                <td className="num">{c.users}</td>
                <td className="cell-muted num">{c.lastLogin ? frDate(c.lastLogin) : "Jamais"}</td>
                <td>
                  {c.subscription ? (
                    <>
                      <span className={`pill ${c.subscriptionState === "ok" ? "blue" : "amber"}`}>
                        {c.subscriptionState === "expired" ? "Expiré" : c.subscriptionState === "soon" ? "Bientôt échu" : c.subscription.plan || "Suivi"}
                      </span>
                      {c.subscription.expiresAt && <div className="cell-muted">{frDate(c.subscription.expiresAt)}</div>}
                    </>
                  ) : <span className="cell-muted">—</span>}
                </td>
                <td>
                  <span className={`pill ${!c.isActive ? "gray" : c.setupPending ? "amber" : "green"}`}><i />{!c.isActive ? "Suspendue" : c.setupPending ? "À configurer" : "Active"}</span>
                </td>
                <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                  <Link className="icon-btn" href={`/superadmin/entreprises/${c.id}`} aria-label={`Ouvrir ${c.name}`} title="Agences et utilisateurs">
                    <Eye size={14} />
                  </Link>
                  <GodModeButton companyId={c.id} companyName={c.name} compact />
                  <button className="icon-btn" onClick={() => openEdit(c)} disabled={pending} aria-label={`Modifier ${c.name}`} title="Modifier">
                    <Pencil size={14} />
                  </button>
                  <button className="icon-btn" onClick={() => openSubscription(c)} disabled={pending} aria-label={`Abonnement de ${c.name}`} title="Abonnement">
                    <CalendarClock size={14} />
                  </button>
                  <button className="icon-btn" onClick={() => newPassword(c)} disabled={pending || !c.adminLogin} aria-label={`Nouveau mot de passe pour ${c.name}`} title="Nouveau mot de passe administrateur">
                    <KeyRound size={14} />
                  </button>
                  <button className="icon-btn" onClick={() => toggle(c)} disabled={pending}
                    aria-label={`${c.isActive ? "Suspendre" : "Réactiver"} ${c.name}`}
                    title={c.isActive ? "Suspendre" : "Réactiver"}
                    style={{ color: c.isActive ? "var(--amber)" : "var(--green)" }}>
                    <Power size={14} />
                  </button>
                  <button className="icon-btn" onClick={() => remove(c)} disabled={pending} aria-label={`Supprimer ${c.name}`} title="Supprimer définitivement" style={{ color: "var(--red)" }}>
                    <Trash2 size={14} />
                  </button>
                </td>
              </tr>
            ))}
            {shown.length === 0 && (
              <tr><td colSpan={8} style={{ textAlign: "center", padding: 24, color: "var(--muted)" }}>{companies.length ? "Aucune entreprise pour ce filtre." : "Aucune entreprise enregistrée."}</td></tr>
            )}
          </tbody>
        </table>
      </div>

      {subscribing && (
        <div className="modal-backdrop" onClick={() => setSubscribing(null)}>
          <div className="modal-card" style={{ maxWidth: 460 }} onClick={(e) => e.stopPropagation()}>
            <header className="modal-head">
              <div><h3>Abonnement</h3><p>{subscribing.name}</p></div>
              <button className="icon-btn" onClick={() => setSubscribing(null)} aria-label="Fermer"><X size={16} /></button>
            </header>
            <div className="modal-body">
              <div className="form-grid-2">
                <label className="field"><span>Formule</span>
                  <select style={inputStyle} value={sub.plan} onChange={(e) => setSub({ ...sub, plan: e.target.value })}>
                    <option value="">—</option>
                    {PLANS.map((p) => <option key={p}>{p}</option>)}
                  </select>
                </label>
                <label className="field"><span>Échéance</span><input style={inputStyle} type="date" value={sub.expiresAt} onChange={(e) => setSub({ ...sub, expiresAt: e.target.value })} /></label>
                <label className="field" style={{ gridColumn: "1 / -1" }}><span>Note interne</span><input style={inputStyle} value={sub.note} onChange={(e) => setSub({ ...sub, note: e.target.value })} placeholder="Montant, mode de paiement, contact…" /></label>
              </div>
              <p className="cell-muted">Suivi interne : une échéance dépassée n&apos;interrompt pas l&apos;accès. Utilisez « Suspendre » pour le couper.</p>
              {error && <p className="form-error">{error}</p>}
            </div>
            <footer className="modal-foot">
              <button className="btn btn-secondary" onClick={() => setSubscribing(null)}>Annuler</button>
              <button className="btn btn-primary" onClick={saveSubscription} disabled={pending}>{pending ? <><Spinner size={13} /> Enregistrement…</> : "Enregistrer"}</button>
            </footer>
          </div>
        </div>
      )}

      {editing && (
        <div className="modal-backdrop" onClick={() => setEditing(null)}>
          <div className="modal-card" style={{ maxWidth: 560 }} onClick={(e) => e.stopPropagation()}>
            <header className="modal-head">
              <div><h3>Modifier l&apos;entreprise</h3><p>{editing.name}</p></div>
              <button className="icon-btn" onClick={() => setEditing(null)} aria-label="Fermer"><X size={16} /></button>
            </header>
            <div className="modal-body">
              <div className="form-grid-2">
                <label className="field"><span>Nom</span><input style={inputStyle} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
                <label className="field"><span>Forme juridique</span><input style={inputStyle} value={form.legalForm} onChange={(e) => setForm({ ...form, legalForm: e.target.value })} placeholder="SA, SARL…" /></label>
                <label className="field"><span>N° fiscal</span><input style={inputStyle} value={form.taxId} onChange={(e) => setForm({ ...form, taxId: e.target.value })} /></label>
                <label className="field"><span>Email</span><input style={inputStyle} type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></label>
                <label className="field"><span>Téléphone</span><input style={inputStyle} value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></label>
              </div>
              {error && <p className="form-error">{error}</p>}
            </div>
            <footer className="modal-foot">
              <button className="btn btn-secondary" onClick={() => setEditing(null)}>Annuler</button>
              <button className="btn btn-primary" onClick={saveEdit} disabled={pending}>{pending ? <><Spinner size={13} /> Enregistrement…</> : "Enregistrer"}</button>
            </footer>
          </div>
        </div>
      )}

      {deleting && (
        <div className="modal-backdrop" onClick={() => !pending && setDeleting(null)}>
          <div className="modal-card" style={{ maxWidth: 480 }} onClick={(e) => e.stopPropagation()}>
            <header className="modal-head">
              <div>
                <h3 style={{ color: "var(--red)" }}>Supprimer l&apos;entreprise</h3>
                <p>{deleting.name}</p>
              </div>
              <button className="icon-btn" onClick={() => !pending && setDeleting(null)} aria-label="Fermer"><X size={16} /></button>
            </header>
            <div className="modal-body" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <p style={{ margin: 0, fontSize: 13, lineHeight: 1.5 }}>
                Cette action supprime <b>définitivement</b> l&apos;entreprise <b>{deleting.name}</b> ainsi que ses{" "}
                <b>{deleting.agencies} agence(s)</b>, ses <b>{deleting.users} utilisateur(s)</b>, ses documents, stocks et écritures comptables.
              </p>
              <label className="field">
                <span>Tapez <b>{deleting.name}</b> pour confirmer</span>
                <input
                  style={inputStyle}
                  value={confirmName}
                  onChange={(e) => setConfirmName(e.target.value)}
                  placeholder={deleting.name}
                  autoFocus
                />
              </label>
              {error && <p className="form-error">{error}</p>}
            </div>
            <footer className="modal-foot">
              <button className="btn btn-secondary" onClick={() => setDeleting(null)} disabled={pending}>Annuler</button>
              <button
                className="btn btn-danger"
                onClick={confirmDelete}
                disabled={pending || confirmName.trim() !== deleting.name.trim()}
              >
                {pending ? <><Spinner size={13} /> Suppression…</> : "Supprimer définitivement"}
              </button>
            </footer>
          </div>
        </div>
      )}
    </section>
  );
}
