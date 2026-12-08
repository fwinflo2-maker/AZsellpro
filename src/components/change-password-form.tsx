"use client";

import { PasswordInput } from "@/components/password-input";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { KeyRound } from "lucide-react";
import { changeOwnPasswordAction } from "@/app/changer-mot-de-passe/actions";
import { Spinner } from "@/components/spinner";

/** Formulaire de changement de mot de passe (compte connecté). */
export function ChangePasswordForm() {
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    startTransition(async () => {
      const res = await changeOwnPasswordAction({ password, confirm });
      if (!res.ok) { setError(res.error ?? "Erreur."); return; }
      router.replace("/espace");
      router.refresh();
    });
  }

  const inputStyle = {
    width: "100%", padding: "11px 13px", borderRadius: 10, font: "inherit", fontSize: 14,
    border: "1px solid var(--line)", background: "var(--surface)",
    color: "var(--ink)", outline: "none",
  } as const;

  return (
    <form onSubmit={submit} style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <p style={{ margin: 0, color: "var(--accent-strong)", fontSize: 12.5, lineHeight: 1.55 }}>
        Votre compte utilise un mot de passe temporaire. Choisissez un nouveau mot de passe
        pour accéder à l&apos;application — 8 caractères minimum.
      </p>
      <label style={{ display: "flex", flexDirection: "column", gap: 6, fontSize: 12, fontWeight: 650, color: "var(--ink-3)" }}>
        Nouveau mot de passe
        <PasswordInput required autoComplete="new-password" minLength={8}
          value={password} onChange={(e) => setPassword(e.target.value)} style={inputStyle} />
      </label>
      <label style={{ display: "flex", flexDirection: "column", gap: 6, fontSize: 12, fontWeight: 650, color: "var(--ink-3)" }}>
        Confirmation
        <PasswordInput required autoComplete="new-password" minLength={8}
          value={confirm} onChange={(e) => setConfirm(e.target.value)} style={inputStyle} />
      </label>
      {error && <p role="alert" style={{ margin: 0, color: "var(--red)", fontSize: 12.5, fontWeight: 600 }}>{error}</p>}
      <button type="submit" disabled={pending}
        style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 8, marginTop: 4,
          padding: "12px 16px", borderRadius: 10, border: 0, cursor: "pointer",
          background: "#4F46E5", color: "#fff", font: "inherit", fontSize: 14, fontWeight: 700 }}>
        {pending ? <><Spinner size={15} /> Enregistrement…</> : <><KeyRound size={15} /> Définir mon mot de passe</>}
      </button>
    </form>
  );
}
