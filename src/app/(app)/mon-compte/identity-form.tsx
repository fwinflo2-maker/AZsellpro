"use client";

import { useState, useTransition, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { PasswordInput } from "@/components/password-input";
import { fieldInput } from "@/components/window";
import { Spinner } from "@/components/spinner";
import { saveMyIdentityAction } from "./actions";

/** Nom et identifiant de connexion de l'administrateur de l'entreprise. */
export function IdentityForm({ name: initialName, login: initialLogin }: { name: string; login: string }) {
  const router = useRouter();
  const [name, setName] = useState(initialName);
  const [login, setLogin] = useState(initialLogin);
  const [password, setPassword] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, startTransition] = useTransition();

  function submit(e: FormEvent) {
    e.preventDefault();
    setMsg(null);
    startTransition(async () => {
      const res = await saveMyIdentityAction({ name, login, currentPassword: password });
      setMsg(res.ok ? { ok: true, text: res.message ?? "Enregistré." } : { ok: false, text: res.error ?? "Erreur." });
      if (res.ok) { setPassword(""); router.refresh(); }
    });
  }

  return (
    <form className="card win-form" onSubmit={submit}>
      <header className="card-head"><div><h2>Mon nom et mon identifiant</h2><p>L&apos;identifiant peut être un simple nom, sans « @ ».</p></div></header>
      <div className="card-body">
        <label className="field"><span>Nom</span><input style={fieldInput} value={name} onChange={(e) => setName(e.target.value)} required /></label>
        <label className="field"><span>Identifiant de connexion</span><input style={fieldInput} value={login} onChange={(e) => setLogin(e.target.value)} required autoCapitalize="none" autoComplete="username" /></label>
        <label className="field"><span>Mot de passe actuel</span><PasswordInput value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required /></label>
        {msg && <p className={msg.ok ? "form-success" : "form-error"} role={msg.ok ? "status" : "alert"}>{msg.text}</p>}
      </div>
      <footer className="win-form-foot"><button type="submit" className="btn btn-primary" disabled={pending}>{pending ? <Spinner size={13} /> : null} Enregistrer</button></footer>
    </form>
  );
}
