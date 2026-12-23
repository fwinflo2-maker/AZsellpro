"use client";

import { askConfirm } from "@/lib/dialogs";
import { useState, useTransition, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { ShieldCheck } from "lucide-react";
import { Spinner } from "@/components/spinner";
import { createPrincipalAdminAction } from "../../actions";

export function PrincipalAdminCard({ companyId, login }: { companyId: string; login: string | null }) {
  const router = useRouter();
  const [value, setValue] = useState("");
  const [created, setCreated] = useState<{ login: string; password: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!await askConfirm("Créer l'administrateur principal ? La gestion des agences lui sera alors réservée : le directeur général ne l'aura plus.")) return;
    setError(null);
    startTransition(async () => {
      const res = await createPrincipalAdminAction(companyId, value);
      if (!res.ok) return setError(res.error ?? "Erreur.");
      setCreated({ login: res.login!, password: res.password! });
      router.refresh();
    });
  }

  return (
    <div className="card" style={{ padding: "16px 18px" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11.5, color: "var(--muted)", fontWeight: 600 }}>
        <ShieldCheck size={13} /> Administrateur principal (invisible dans l&apos;entreprise)
      </div>
      {created ? (
        <p style={{ margin: "8px 0 0", fontSize: 13 }}>
          Identifiant : <b>{created.login}</b><br />
          Mot de passe provisoire : <b className="num">{created.password}</b><br />
          <small className="cell-muted">Notez-le maintenant : il ne sera plus affiché.</small>
        </p>
      ) : login ? (
        <p style={{ margin: "8px 0 0", fontSize: 13 }}>Identifiant : <b>{login}</b></p>
      ) : (
        <form onSubmit={submit} style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 8 }}>
          <label className="field"><span>Pseudo de connexion</span>
            <input value={value} onChange={(e) => setValue(e.target.value)} required />
          </label>
          <button type="submit" className="btn btn-primary btn-sm" disabled={pending}>
            {pending ? <><Spinner size={13} /> Création…</> : "Créer"}
          </button>
          {error && <p className="form-error">{error}</p>}
        </form>
      )}
    </div>
  );
}
