"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Trash2, X } from "lucide-react";
import { deleteCompanyAction } from "../../actions";
import { Spinner } from "@/components/spinner";

export function DeleteCompanyButton({ companyId, companyName, agencies, users, compact }: {
  compact?: boolean;
  companyId: string;
  companyName: string;
  agencies: number;
  users: number;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [confirmName, setConfirmName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function confirm() {
    setError(null);
    startTransition(async () => {
      const res = await deleteCompanyAction(companyId);
      if (res.ok) {
        router.push("/superadmin/entreprises");
        router.refresh();
      } else {
        setError(res.error ?? "Erreur.");
      }
    });
  }

  return (
    <>
      <button type="button" className="btn btn-danger btn-sm" onClick={() => { setConfirmName(""); setError(null); setOpen(true); }}>
        <Trash2 size={14} /> {compact ? "Supprimer" : "Supprimer l'entreprise"}
      </button>

      {open && (
        <div className="modal-backdrop" onClick={() => !pending && setOpen(false)}>
          <div className="modal-card" style={{ maxWidth: 480 }} onClick={(e) => e.stopPropagation()}>
            <header className="modal-head">
              <div>
                <h3 style={{ color: "var(--red)" }}>Supprimer l&apos;entreprise</h3>
                <p>{companyName}</p>
              </div>
              <button className="icon-btn" onClick={() => !pending && setOpen(false)} aria-label="Fermer"><X size={16} /></button>
            </header>
            <div className="modal-body" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <p style={{ margin: 0, fontSize: 13, lineHeight: 1.5 }}>
                Cette action supprime <b>définitivement</b> <b>{companyName}</b> ainsi que ses{" "}
                <b>{agencies} agence(s)</b>, ses <b>{users} utilisateur(s)</b>, ses documents, stocks et écritures comptables.
              </p>
              <label className="field">
                <span>Tapez <b>{companyName}</b> pour confirmer</span>
                <input
                  style={{ width: "100%", padding: "9px 11px", borderRadius: 9, border: "1px solid var(--line)", background: "var(--surface)", font: "inherit", fontSize: 13 }}
                  value={confirmName}
                  onChange={(e) => setConfirmName(e.target.value)}
                  placeholder={companyName}
                  autoFocus
                />
              </label>
              {error && <p className="form-error">{error}</p>}
            </div>
            <footer className="modal-foot">
              <button className="btn btn-secondary" onClick={() => setOpen(false)} disabled={pending}>Annuler</button>
              <button className="btn btn-danger" onClick={confirm} disabled={pending || confirmName.trim() !== companyName.trim()}>
                {pending ? <><Spinner size={13} /> Suppression…</> : "Supprimer définitivement"}
              </button>
            </footer>
          </div>
        </div>
      )}
    </>
  );
}
