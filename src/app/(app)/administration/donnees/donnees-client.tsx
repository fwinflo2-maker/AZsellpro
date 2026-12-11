"use client";

import { useState, useTransition, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Database, Download, History, RotateCcw, ShieldCheck, Trash2, Upload } from "lucide-react";
import { Window, Flash, Stat, StatRow, fieldInput } from "@/components/window";
import { Spinner } from "@/components/spinner";
import { PasswordInput } from "@/components/password-input";
import { backupNowAction, resetDataAction } from "./actions";

type Mode = "operations" | "all";
const CONFIRM: Record<Mode, string> = { operations: "REINITIALISER", all: "SUPPRIMER TOUT" };

interface Backup { id: string; label: string; status: string; kind: string; sizeBytes: number; startedAt: string; error: string }
interface Counts {
  documents: number; purchases: number; payments: number; entries: number; movements: number;
  cashSessions: number; items: number; customers: number; suppliers: number; bankAccounts: number;
}

const fmtSize = (n: number) => (n > 1_048_576 ? `${(n / 1_048_576).toFixed(1)} Mo` : n > 1024 ? `${Math.round(n / 1024)} Ko` : `${n} o`);
const n = (v: number) => v.toLocaleString("fr-FR");

export function DonneesClient({ canReset, counts, backups }: { canReset: boolean; counts: Counts; backups: Backup[] }) {
  const router = useRouter();
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [lastBackup, setLastBackup] = useState<string | null>(null);
  const [label, setLabel] = useState("");
  const [mode, setMode] = useState<Mode | null>(null);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [pending, startTransition] = useTransition();
  const [restoreOpen, setRestoreOpen] = useState(false);
  const [restoreRun, setRestoreRun] = useState("");
  const [restoreFile, setRestoreFile] = useState<File | null>(null);
  const [restoreConfirm, setRestoreConfirm] = useState("");
  const [restorePassword, setRestorePassword] = useState("");
  const [restoring, setRestoring] = useState(false);

  function backup() {
    setNotice(null); setError(null);
    startTransition(async () => {
      const res = await backupNowAction(label);
      if (!res.ok) return setError(res.error ?? "Erreur.");
      setNotice(res.message ?? "Sauvegarde terminée.");
      setLastBackup(res.backupId ?? null);
      setLabel("");
      router.refresh();
    });
  }

  function openReset(m: Mode) {
    setRestoreOpen(false);
    setMode(m); setPassword(""); setConfirm(""); setError(null); setNotice(null);
  }

  function reset(e: FormEvent) {
    e.preventDefault();
    if (!mode) return;
    setError(null); setNotice(null);
    startTransition(async () => {
      const res = await resetDataAction({ mode, password, confirm });
      if (!res.ok) return setError(res.error ?? "Erreur.");
      setNotice(res.message ?? "Terminé.");
      setLastBackup(res.backupId ?? null);
      setMode(null); setPassword(""); setConfirm("");
      router.refresh();
    });
  }

  function openRestore(runId = "") {
    setRestoreOpen(true); setRestoreRun(runId); setRestoreFile(null); setRestoreConfirm(""); setRestorePassword("");
    setMode(null); setError(null); setNotice(null);
  }

  async function restore(e: FormEvent) {
    e.preventDefault();
    setError(null); setNotice(null); setRestoring(true);
    try {
      const body = new FormData();
      if (restoreFile) body.set("file", restoreFile);
      else body.set("runId", restoreRun);
      body.set("password", restorePassword);
      body.set("confirm", restoreConfirm);
      const res = await fetch("/api/sauvegardes/restaurer", { method: "POST", body });
      const data = (await res.json().catch(() => null)) as { ok?: boolean; error?: string; restored?: number; backupId?: string; backupDate?: string } | null;
      if (!data?.ok) { setError(data?.error ?? `Restauration impossible (erreur ${res.status}).`); return; }
      const when = data.backupDate ? new Date(data.backupDate).toLocaleString("fr-FR") : "";
      setNotice(`Sauvegarde${when ? ` du ${when}` : ""} restaurée (${(data.restored ?? 0).toLocaleString("fr-FR")} enregistrements). L'état d'avant la restauration a été sauvegardé.`);
      setLastBackup(data.backupId ?? null);
      setRestoreOpen(false);
      router.refresh();
    } catch {
      setError("Connexion interrompue pendant la restauration. Rechargez la page pour voir l'état des données.");
    } finally {
      setRestoring(false);
    }
  }

  const busy = pending || restoring;

  return (
    <Window domain="general" eyebrow={canReset ? "Zone de danger" : "Base de données"} title={canReset ? "Points de restauration et suppression" : "Sauvegarde des données"} icon={Database}
      subtitle={canReset ? "Créer des points de restauration, revenir à l'un d'eux, réinitialiser les opérations ou tout supprimer." : "Sauvegarder les données de l'entreprise et télécharger une copie."}>
      <Flash notice={notice} error={error} />
      {lastBackup && (
        <p style={{ margin: 0 }}>
          <a className="btn btn-secondary btn-sm" href={`/api/sauvegardes/${lastBackup}`} download>
            <Download size={13} /> Télécharger la sauvegarde
          </a>
        </p>
      )}

      <StatRow>
        <Stat label="Pièces de vente" value={n(counts.documents)} />
        <Stat label="Commandes et factures fournisseurs" value={n(counts.purchases)} />
        <Stat label="Règlements" value={n(counts.payments)} />
        <Stat label="Écritures comptables" value={n(counts.entries)} />
        <Stat label="Mouvements de stock" value={n(counts.movements)} />
        <Stat label="Sessions de caisse" value={n(counts.cashSessions)} />
        <Stat label="Articles" value={n(counts.items)} />
        <Stat label="Clients / fournisseurs" value={`${n(counts.customers)} / ${n(counts.suppliers)}`} />
      </StatRow>

      <section className="card">
        <header className="card-head">
          <div>
            <h2>1. Points de restauration</h2>
            <p>Copie complète de l&apos;entreprise (fiches, opérations, comptabilité, paramétrage) au format JSON. Téléchargez-la pour la garder sur votre ordinateur.</p>
          </div>
          <span style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <input style={{ ...fieldInput, width: 220 }} value={label} maxLength={160} onChange={(e) => setLabel(e.target.value)} placeholder="Nom du point (facultatif)" aria-label="Nom du point de restauration" />
            <button type="button" className="btn btn-primary btn-sm" onClick={backup} disabled={pending}>
              {pending && !mode ? <><Spinner size={13} /> Création…</> : <><ShieldCheck size={13} /> Créer un point de restauration</>}
            </button>
          </span>
        </header>
        <div className="table-wrap">
          <table className="tbl tbl-compact">
            <thead><tr><th>Date</th><th>Type</th><th className="num">Taille</th><th>Statut</th><th /></tr></thead>
            <tbody>
              {backups.map((b) => (
                <tr key={b.id}>
                  <td className="cell-muted">{b.startedAt}{b.label && <div className="cell-strong">{b.label}</div>}</td>
                  <td>{b.kind === "SCHEDULED" ? "Planifiée" : "Manuelle"}</td>
                  <td className="num">{b.sizeBytes ? fmtSize(b.sizeBytes) : "—"}</td>
                  <td>
                    <span className={`pill ${b.status === "SUCCESS" ? "green" : b.status === "FAILED" ? "red" : "amber"}`}><i />
                      {b.status === "SUCCESS" ? "Réussie" : b.status === "FAILED" ? "Échec" : "En cours"}
                    </span>
                    {b.error && <div className="cell-muted" style={{ fontSize: 11, color: "var(--red)" }}>{b.error.slice(0, 80)}</div>}
                  </td>
                  <td style={{ textAlign: "right" }}>
                    {b.status === "SUCCESS" && (
                      <span style={{ display: "inline-flex", gap: 6 }}>
                        <a className="btn btn-secondary btn-sm" href={`/api/sauvegardes/${b.id}`} download>
                          <Download size={13} /> Télécharger
                        </a>
                        {canReset && (
                          <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => openRestore(b.id)}>
                            <History size={13} /> Restaurer
                          </button>
                        )}
                      </span>
                    )}
                  </td>
                </tr>
              ))}
              {backups.length === 0 && (
                <tr><td colSpan={5} style={{ textAlign: "center", padding: 22, color: "var(--muted)" }}>Aucune sauvegarde pour l&apos;instant.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {canReset && (<>
      <section className="card">
        <header className="card-head">
          <div>
            <h2>2. Réinitialiser ou supprimer les données</h2>
            <p>Une sauvegarde est toujours faite juste avant ; si elle échoue, rien n&apos;est effacé. Le journal d&apos;audit est conservé.</p>
          </div>
        </header>
        <div className="card-body" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))", gap: 14 }}>
          <article style={{ border: "1px solid var(--line)", borderRadius: 10, padding: 14, display: "flex", flexDirection: "column", gap: 8 }}>
            <b>Réinitialiser les opérations</b>
            <p className="cell-muted" style={{ margin: 0, fontSize: 12.5 }}>
              Efface ventes, achats, règlements, caisse, banque, écritures comptables, stocks, inventaires, transferts et immobilisations. Les stocks repartent à zéro et la numérotation à 1.
              <br />Conservés : articles, clients, fournisseurs, vendeuses, comptes bancaires, utilisateurs, agences et paramétrage.
            </p>
            <div style={{ marginTop: "auto" }}>
              <button type="button" className="btn btn-secondary btn-sm" disabled={!canReset || busy} onClick={() => openReset("operations")}>
                <RotateCcw size={13} /> Réinitialiser les opérations
              </button>
            </div>
          </article>
          <article style={{ border: "1px solid var(--red)", borderRadius: 10, padding: 14, display: "flex", flexDirection: "column", gap: 8 }}>
            <b style={{ color: "var(--red)" }}>Supprimer toutes les données</b>
            <p className="cell-muted" style={{ margin: 0, fontSize: 12.5 }}>
              Tout ce que fait la réinitialisation, plus les articles, catégories, clients, fournisseurs, vendeuses et comptes bancaires.
              <br />Conservés : l&apos;entreprise (capital, NIU, RCCM, logo), les agences, les caisses, les utilisateurs et profils, le plan comptable, les taxes et les exercices.
            </p>
            <div style={{ marginTop: "auto" }}>
              <button type="button" className="btn btn-secondary btn-sm" style={{ color: "var(--red)" }} disabled={!canReset || busy} onClick={() => openReset("all")}>
                <Trash2 size={13} /> Supprimer toutes les données
              </button>
            </div>
          </article>
        </div>
        {!canReset && (
          <p className="cell-muted" style={{ padding: "0 16px 14px", fontSize: 12 }}>
            Seul l&apos;administrateur de l&apos;entreprise (direction générale) peut réinitialiser ou supprimer les données.
          </p>
        )}

        {mode && (
          <form onSubmit={reset} className="card-body" style={{ borderTop: "1px solid var(--line)", display: "flex", flexDirection: "column", gap: 10, maxWidth: 520 }}>
            <b style={{ color: mode === "all" ? "var(--red)" : undefined }}>
              {mode === "all" ? "Confirmer la suppression de toutes les données" : "Confirmer la réinitialisation des opérations"}
            </b>
            <p className="cell-muted" style={{ margin: 0, fontSize: 12.5 }}>
              Cette action ne s&apos;annule pas depuis l&apos;application. La sauvegarde faite juste avant reste téléchargeable ci-dessus.
            </p>
            <label className="field"><span>Votre mot de passe</span>
              <PasswordInput style={fieldInput} autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required autoFocus />
            </label>
            <label className="field"><span>Tapez « {CONFIRM[mode]} » pour confirmer</span>
              <input style={fieldInput} value={confirm} onChange={(e) => setConfirm(e.target.value)} required autoComplete="off" />
            </label>
            <div style={{ display: "flex", gap: 8 }}>
              <button type="submit" className="btn btn-primary" disabled={pending || confirm.trim().toUpperCase() !== CONFIRM[mode] || !password}
                style={mode === "all" ? { background: "var(--red)", borderColor: "var(--red)" } : undefined}>
                {pending ? <><Spinner size={13} /> Sauvegarde puis effacement…</> : mode === "all" ? "Sauvegarder puis tout supprimer" : "Sauvegarder puis réinitialiser"}
              </button>
              <button type="button" className="btn btn-secondary" onClick={() => setMode(null)} disabled={pending}>Annuler</button>
            </div>
          </form>
        )}
      </section>
      <section className="card">
        <header className="card-head">
          <div>
            <h2>3. Restaurer une sauvegarde</h2>
            <p>Remplace les fiches et opérations actuelles par celles de la sauvegarde. L&apos;état actuel est sauvegardé juste avant, la restauration peut donc être annulée en restaurant cette copie.</p>
          </div>
          <button type="button" className="btn btn-secondary btn-sm" disabled={!canReset || busy} onClick={() => openRestore("")}>
            <Upload size={13} /> Restaurer…
          </button>
        </header>
        {restoreOpen && (
          <form onSubmit={restore} className="card-body" style={{ display: "flex", flexDirection: "column", gap: 10, maxWidth: 560 }}>
            <label className="field"><span>Sauvegarde du serveur</span>
              <select style={fieldInput} value={restoreFile ? "" : restoreRun} disabled={!!restoreFile} onChange={(e) => setRestoreRun(e.target.value)}>
                <option value="">— Choisir —</option>
                {backups.filter((b) => b.status === "SUCCESS").map((b) => (
                  <option key={b.id} value={b.id}>{b.startedAt} · {b.label || fmtSize(b.sizeBytes)}</option>
                ))}
              </select>
            </label>
            <label className="field"><span>… ou fichier téléchargé (.json)</span>
              <input style={fieldInput} type="file" accept=".json,application/json" onChange={(e) => setRestoreFile(e.target.files?.[0] ?? null)} />
            </label>
            <p className="cell-muted" style={{ margin: 0, fontSize: 12 }}>
              Seule une sauvegarde de cette entreprise est acceptée. Les utilisateurs, agences, profils et le journal d&apos;audit ne sont pas modifiés.
            </p>
            <label className="field"><span>Votre mot de passe</span>
              <PasswordInput style={fieldInput} autoComplete="current-password" value={restorePassword} onChange={(e) => setRestorePassword(e.target.value)} required />
            </label>
            <label className="field"><span>Tapez « RESTAURER » pour confirmer</span>
              <input style={fieldInput} value={restoreConfirm} onChange={(e) => setRestoreConfirm(e.target.value)} required autoComplete="off" />
            </label>
            <div style={{ display: "flex", gap: 8 }}>
              <button type="submit" className="btn btn-primary"
                disabled={busy || !restorePassword || restoreConfirm.trim().toUpperCase() !== "RESTAURER" || (!restoreFile && !restoreRun)}>
                {restoring ? <><Spinner size={13} /> Sauvegarde puis restauration…</> : "Sauvegarder l'état actuel puis restaurer"}
              </button>
              <button type="button" className="btn btn-secondary" onClick={() => setRestoreOpen(false)} disabled={restoring}>Annuler</button>
            </div>
          </form>
        )}
      </section>
      </>)}
    </Window>
  );
}
