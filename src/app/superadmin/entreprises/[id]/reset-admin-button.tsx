"use client";

import { askText, tell } from "@/lib/dialogs";
import { useState, useTransition } from "react";
import { KeyRound } from "lucide-react";
import { Spinner } from "@/components/spinner";
import { resetCompanyAdminPasswordAction } from "../../actions";

export function ResetAdminPasswordButton({ companyId, adminEmail }: { companyId: string; adminEmail: string }) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  async function reset() {
    const pwd = await askText(`Nouveau mot de passe pour le compte administrateur ${adminEmail} (8 caractères min.) :`);
    if (pwd === null) return;
    setError(null);
    startTransition(async () => {
      const res = await resetCompanyAdminPasswordAction(companyId, pwd);
      if (res.ok) {
        tell(`Mot de passe de ${adminEmail} réinitialisé — l'utilisateur devra le changer à la prochaine connexion.`);
      } else {
        setError(res.error ?? "Erreur.");
      }
    });
  }

  return (
    <>
      <button className="btn btn-secondary btn-sm" onClick={reset} disabled={pending} style={{ marginTop: 10 }}>
        {pending ? <><Spinner size={13} /> Réinitialisation…</> : <><KeyRound size={13} /> Réinitialiser le mot de passe</>}
      </button>
      {error && <p className="form-error" style={{ marginTop: 8 }}>{error}</p>}
    </>
  );
}
