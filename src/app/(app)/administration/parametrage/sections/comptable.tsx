"use client";

import { askConfirm } from "@/lib/dialogs";
import { DeleteButton } from "@/components/delete-button";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Download, FileDown, Pencil, Plus, X } from "lucide-react";
import { importOhadaAction, saveAccountAction, saveDefaultAccountAction } from "../actions";
import { Spinner } from "@/components/spinner";
import { AccountSelect } from "@/components/account-select";
import { rowEdit } from "@/components/popup";

interface AccountRow { id: string; code: string; label: string; class: number; parentId: string | null }
export interface PlanVersionStatusView { version: string; appliedAt: string; created: number; relabeled: number; warnings: string[]; errors: string[]; upToDate: boolean }
interface DefaultKey { key: string; label: string; example: string; prefix: string }

const input = { width: "100%", padding: "9px 11px", borderRadius: 9, border: "1px solid var(--line)", background: "var(--surface)", font: "inherit", fontSize: 13, color: "var(--ink)" };
const CLASSES = ["", "Capitaux", "Immobilisations", "Stocks", "Tiers", "Trésorerie", "Charges", "Produits", "H.A.O.", "Engagements"];

export function ComptableSection({ planStatus, accounts, defaultAccounts, defaultAccountKeys, canEdit }: {
  planStatus?: PlanVersionStatusView | null; accounts: AccountRow[]; defaultAccounts: Record<string, string>; defaultAccountKeys: DefaultKey[]; canEdit: boolean;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<AccountRow | null>(null);
  const [search, setSearch] = useState("");
  const [form, setForm] = useState({ code: "", label: "", class: "6", parentId: "" });
  const [defEdit, setDefEdit] = useState<string | null>(null);
  const [defValue, setDefValue] = useState("");

  const filtered = accounts.filter((a) =>
    !search || a.code.includes(search) || a.label.toLowerCase().includes(search.toLowerCase()),
  );

  function submitAccount(e: React.FormEvent) {
    e.preventDefault(); setError(null);
    startTransition(async () => {
      const res = await saveAccountAction({
        id: editing?.id, code: form.code, label: form.label,
        class: Number(form.class), parentId: form.parentId || null,
      });
      if (!res.ok) setError(res.error ?? "Erreur.");
      else { setShowForm(false); setNotice(res.message ?? "OK."); router.refresh(); }
    });
  }

  async function runOhada() {
    if (!await askConfirm("Importer la nomenclature SYSCOHADA révisé ? Les comptes existants ne sont pas écrasés.")) return;
    setError(null); setNotice(null);
    startTransition(async () => {
      const res = await importOhadaAction();
      if (!res.ok) setError(res.error ?? "Erreur.");
      else { setNotice(res.message ?? "OK."); router.refresh(); }
    });
  }

  async function downloadPlanPdf() {
    setError(null);
    try {
      const res = await fetch("/api/rapports/pdf", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          key: "plan-comptable-syscohada",
          title: "Plan comptable SYSCOHADA révisé",
          period: `${accounts.length} comptes`,
          headers: ["Code", "Libellé", "Classe", "Parent"],
          rows: filtered.map((a) => [
            a.code,
            a.label,
            `${a.class} — ${CLASSES[a.class] ?? ""}`,
            parentLabel(a.parentId) || "—",
          ]),
        }),
      });
      if (!res.ok) throw new Error("Impossible de générer le PDF.");
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `plan-comptable-syscohada-${new Date().toISOString().slice(0, 10)}.pdf`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erreur PDF.");
    }
  }

  function saveDefault(key: string) {
    setError(null);
    startTransition(async () => {
      const res = await saveDefaultAccountAction(key, defValue);
      if (!res.ok) setError(res.error ?? "Erreur.");
      else { setDefEdit(null); setNotice(res.message ?? "OK."); router.refresh(); }
    });
  }

  const parentLabel = (id: string | null) => {
    if (!id) return "";
    const p = accounts.find((a) => a.id === id);
    return p ? `${p.code} — ${p.label}` : "";
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      {error && <p className="form-error">{error}</p>}
      {notice && <p style={{ color: "var(--green)", fontSize: 12.5, fontWeight: 600 }}>{notice}</p>}

      {/* Statut de la mise à niveau SYSCOHADA révisé (appliquée automatiquement au démarrage du serveur) */}
      <section className="card">
        <header className="card-head">
          <div>
            <h2>Conformité SYSCOHADA révisé</h2>
            <p>
              {planStatus
                ? <>Plan comptable mis à niveau automatiquement le {planStatus.appliedAt ? new Date(planStatus.appliedAt).toLocaleString("fr-FR") : "—"} (version {planStatus.version}) : {planStatus.created} compte(s) ajouté(s), {planStatus.relabeled} libellé(s) corrigé(s).{planStatus.upToDate ? "" : " Une nouvelle version est disponible : elle sera appliquée au prochain démarrage, ou immédiatement avec le bouton d'import."}</>
                : "La mise à niveau automatique du plan comptable n'a pas encore été appliquée à cette société. Elle le sera au prochain démarrage du serveur, ou immédiatement avec le bouton « Import SYSCOHADA révisé »."}
            </p>
          </div>
        </header>
        {planStatus && (planStatus.warnings.length > 0 || planStatus.errors.length > 0) && (
          <div style={{ padding: "0 18px 16px", fontSize: 12.5, display: "flex", flexDirection: "column", gap: 6 }}>
            <strong style={{ color: "var(--amber, #b45309)" }}>{planStatus.warnings.length} compte(s) mouvementé(s) à reclasser manuellement (libellé non modifié pour préserver l&apos;historique) :</strong>
            <ul style={{ margin: 0, paddingLeft: 18 }}>
              {planStatus.warnings.map((w) => <li key={w}>{w}</li>)}
              {planStatus.errors.map((e) => <li key={e} style={{ color: "var(--red, #b91c1c)" }}>{e}</li>)}
            </ul>
          </div>
        )}
      </section>

      {/* Comptes par défaut */}
      <section className="card">
        <header className="card-head">
          <div><h2>Comptes par défaut des écritures automatiques</h2><p>Comptes SYSCOHADA utilisés par les ventes, les achats, la caisse et le stock. Laisser vide revient au compte par défaut.</p></div>
        </header>
        <div className="table-wrap">
          <table className="tbl">
            <thead><tr><th>Usage</th><th>Compte configuré</th><th /></tr></thead>
            <tbody>
              {defaultAccountKeys.map((k) => {
                const val = defaultAccounts[k.key] ?? "";
                return (
                  <tr key={k.key}>
                    <td className="cell-strong" style={{ fontSize: 12.5 }}>{k.label}</td>
                    <td>
                      {defEdit === k.key ? (
                        <div style={{ minWidth: 280 }}><AccountSelect accounts={accounts.filter((a) => a.code.startsWith(k.prefix))} value={defValue} onChange={setDefValue} /></div>
                      ) : (
                        <span className="num">{val ? `${val} — ${accounts.find((a) => a.code === val)?.label ?? "?"}` : <span className="cell-muted">{k.example} — {accounts.find((a) => a.code === k.example)?.label ?? "compte SYSCOHADA"} (par défaut)</span>}</span>
                      )}
                    </td>
                    <td style={{ textAlign: "right" }}>
                      {canEdit && (defEdit === k.key ? (
                        <>
                          <button className="btn btn-primary btn-sm" onClick={() => saveDefault(k.key)} disabled={pending}>{pending ? <Spinner size={12} /> : "OK"}</button>
                          <button className="btn btn-secondary btn-sm" style={{ marginLeft: 6 }} onClick={() => setDefEdit(null)}>Annuler</button>
                        </>
                      ) : (
                        <button className="icon-btn" title="Modifier" onClick={() => { setDefEdit(k.key); setDefValue(val); }}><Pencil size={14} /></button>
                      ))}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Plan comptable SYSCOHADA révisé */}
      <section className="card">
        <header className="card-head">
          <div>
            <h2>Plan comptable SYSCOHADA révisé</h2>
            <p>{accounts.length} compte(s) actif(s) · référentiel UEMOA / CEMAC.</p>
          </div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <input style={{ ...input, width: 220 }} placeholder="Rechercher (code ou libellé)…" value={search} onChange={(e) => setSearch(e.target.value)} />
            <button type="button" className="btn btn-secondary btn-sm" onClick={downloadPlanPdf} disabled={accounts.length === 0}>
              <FileDown size={13} /> PDF
            </button>
            {canEdit && <button className="btn btn-secondary btn-sm" onClick={runOhada} disabled={pending}>{pending ? <Spinner size={13} /> : <Download size={13} />} Import SYSCOHADA révisé</button>}
            {canEdit && <button className="btn btn-primary btn-sm" onClick={() => { setEditing(null); setForm({ code: "", label: "", class: "6", parentId: "" }); setShowForm(true); }}><Plus size={13} /> Compte</button>}
          </div>
        </header>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, padding: "0 16px 12px" }}>
          {[
            { code: "443", label: "443 TVA facturée" },
            { code: "444", label: "444 TVA due / crédit" },
            { code: "445", label: "445 TVA récupérable" },
            { code: "511", label: "511 Effets à encaisser (cl. 5)" },
            { code: "121", label: "121/129 Report à nouveau" },
            { code: "131", label: "131/139 Résultat net" },
          ].map((k) => {
            const exists = accounts.some((a) => a.code === k.code);
            return (
              <button
                key={k.code}
                type="button"
                onClick={() => setSearch(search === k.code ? "" : k.code)}
                className={`pill ${exists ? "green" : "orange"}`}
                style={{ cursor: "pointer", border: "none" }}
                title="Cliquer pour filtrer ce compte"
              >
                <i />{k.label}
              </button>
            );
          })}
        </div>
        <div className="table-wrap" style={{ maxHeight: 480, overflow: "auto" }}>
          <table className="tbl">
            <thead><tr><th>Code</th><th>Libellé</th><th>Classe</th><th>Parent</th><th /></tr></thead>
            <tbody>
              {filtered.map((a) => (
                <tr key={a.id} {...rowEdit(canEdit && (() => { setEditing(a); setForm({ code: a.code, label: a.label, class: String(a.class), parentId: a.parentId ?? "" }); setShowForm(true); }))}>
                  <td className="cell-strong num">{a.code}</td>
                  <td>{a.label}</td>
                  <td className="cell-muted">{a.class} — {CLASSES[a.class]}</td>
                  <td className="cell-muted" style={{ fontSize: 11.5 }}>{parentLabel(a.parentId) || "—"}</td>
                  <td style={{ textAlign: "right" }}>
                    {canEdit && <button className="icon-btn" onClick={() => { setEditing(a); setForm({ code: a.code, label: a.label, class: String(a.class), parentId: a.parentId ?? "" }); setShowForm(true); }}><Pencil size={14} /></button>}
                    {canEdit && <DeleteButton kind="account" id={a.id} name={`${a.code} ${a.label}`} />}
                  </td>
                </tr>
              ))}
              {filtered.length === 0 && (
                <tr><td colSpan={5} style={{ textAlign: "center", padding: 24, color: "var(--muted)" }}>Aucun compte — lancez l&apos;import SYSCOHADA révisé.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {showForm && (
        <div className="modal-backdrop" onClick={() => setShowForm(false)}>
          <div className="modal-card" style={{ maxWidth: 520 }} onClick={(e) => e.stopPropagation()}>
            <header className="modal-head">
              <div><h3>{editing ? `Compte ${editing.code}` : "Nouveau compte"}</h3><p>Subdivision du plan comptable.</p></div>
              <button className="icon-btn" onClick={() => setShowForm(false)} aria-label="Fermer"><X size={16} /></button>
            </header>
            <form onSubmit={submitAccount} className="modal-body" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <div className="form-grid-2">
                <label className="field"><span>Code *</span><input style={input} value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} required disabled={!!editing} /></label>
                <label className="field"><span>Classe *</span>
                  <select style={input} value={form.class} onChange={(e) => setForm({ ...form, class: e.target.value })}>
                    {CLASSES.map((c, i) => i > 0 && <option key={i} value={i}>{i} — {c}</option>)}
                  </select></label>
              </div>
              <label className="field"><span>Libellé *</span><input style={input} value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} required /></label>
              <label className="field"><span>Compte parent</span>
                <select style={input} value={form.parentId} onChange={(e) => setForm({ ...form, parentId: e.target.value })}>
                  <option value="">— Aucun —</option>
                  {accounts.filter((a) => a.id !== editing?.id).map((a) => <option key={a.id} value={a.id}>{a.code} — {a.label}</option>)}
                </select></label>
              {error && <p className="form-error">{error}</p>}
              <footer className="modal-foot" style={{ padding: 0 }}>
                <button type="button" className="btn btn-secondary" onClick={() => setShowForm(false)}>Annuler</button>
                <button type="submit" className="btn btn-primary" disabled={pending}>{pending ? <><Spinner size={13} /> …</> : "Enregistrer"}</button>
              </footer>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
