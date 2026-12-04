"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Play, ShieldCheck } from "lucide-react";
import { backupAction, testRestoreAction } from "../actions";
import { Spinner } from "@/components/spinner";

interface Backup { id: string; kind: string; status: string; filePath: string; sizeBytes: number; startedAt: string; finishedAt: string; error: string }

const fmtSize = (n: number) => n > 1_048_576 ? `${(n / 1_048_576).toFixed(1)} Mo` : n > 1024 ? `${(n / 1024).toFixed(0)} Ko` : `${n} o`;

export function SauvegardesSection({ backups, canEdit, canView }: { backups: Backup[]; canEdit: boolean; canView: boolean }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [testing, setTesting] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function run() {
    setError(null); setNotice(null);
    startTransition(async () => {
      const res = await backupAction();
      if (!res.ok) setError(res.error ?? "Erreur.");
      else { setNotice(res.message ?? "OK."); router.refresh(); }
    });
  }

  function test(id: string) {
    setError(null); setNotice(null); setTesting(id);
    startTransition(async () => {
      const res = await testRestoreAction(id);
      setTesting(null);
      if (!res.ok) setError(res.error ?? "Erreur.");
      else setNotice(res.message ?? "OK.");
    });
  }

  return (
    <section className="card">
      <header className="card-head">
        <div><h2>Sauvegardes</h2><p>Export complet de la base en JSON horodaté, historique et test de restauration.</p></div>
        {canEdit && <button className="btn btn-primary btn-sm" onClick={run} disabled={pending}><Play size={13} /> {pending ? <><Spinner size={13} /> Sauvegarde…</> : "Sauvegarder maintenant"}</button>}
      </header>
      {error && <p className="form-error" style={{ margin: "0 16px 10px" }}>{error}</p>}
      {notice && <p style={{ margin: "0 16px 10px", color: "var(--green)", fontSize: 12.5, fontWeight: 600 }}>{notice}</p>}

      <div className="table-wrap">
        <table className="tbl">
          <thead><tr><th>Date</th><th>Type</th><th>Fichier</th><th className="num">Taille</th><th>Statut</th><th /></tr></thead>
          <tbody>
            {backups.map((b) => (
              <tr key={b.id}>
                <td className="cell-muted">{b.startedAt}</td>
                <td><span className="pill blue"><i />{b.kind === "SCHEDULED" ? "Planifiée" : "Manuelle"}</span></td>
                <td className="cell-muted" style={{ fontSize: 11.5 }}>{b.filePath || "—"}</td>
                <td className="num">{b.sizeBytes ? fmtSize(b.sizeBytes) : "—"}</td>
                <td>
                  <span className={`pill ${b.status === "SUCCESS" ? "green" : b.status === "FAILED" ? "red" : "amber"}`}><i />
                    {b.status === "SUCCESS" ? "Succès" : b.status === "FAILED" ? "Échec" : "En cours"}
                  </span>
                  {b.error && <div className="cell-muted" style={{ fontSize: 11, color: "var(--red)" }}>{b.error.slice(0, 80)}</div>}
                </td>
                <td style={{ textAlign: "right" }}>
                  {canView && b.status === "SUCCESS" && (
                    <button className="btn btn-secondary btn-sm" disabled={testing === b.id} onClick={() => test(b.id)}>
                      <ShieldCheck size={13} /> {testing === b.id ? "Test…" : "Tester restauration"}
                    </button>
                  )}
                </td>
              </tr>
            ))}
            {backups.length === 0 && (
              <tr><td colSpan={6} style={{ textAlign: "center", padding: 28, color: "var(--muted)" }}>Aucune sauvegarde — lancez la première.</td></tr>
            )}
          </tbody>
        </table>
      </div>
      <p className="cell-muted" style={{ padding: "10px 16px 14px", fontSize: 11.5 }}>
        Les fichiers sont écrits dans <code>backups/</code> à la racine du projet. Le test de restauration vérifie l&apos;intégrité du fichier (JSON complet, toutes les tables présentes) sans réécrire la base.
      </p>
    </section>
  );
}
