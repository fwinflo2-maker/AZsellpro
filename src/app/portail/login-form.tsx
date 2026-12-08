"use client";

import { useActionState } from "react";
import { LogIn } from "lucide-react";
import { PasswordInput } from "@/components/password-input";
import { portalLoginAction, portalPasswordAction } from "./actions";

export function PortalLoginForm() {
  const [state, action, pending] = useActionState(portalLoginAction, null);
  return (
    <form action={action} className="portal-form">
      <label className="field"><span>Email</span><input name="email" type="email" required autoComplete="username" /></label>
      <label className="field"><span>Mot de passe</span><PasswordInput name="password" required autoComplete="current-password" /></label>
      {state?.error && <p className="form-error" role="alert">{state.error}</p>}
      <button className="btn btn-primary" disabled={pending}><LogIn size={15} /> {pending ? "Connexion…" : "Se connecter"}</button>
    </form>
  );
}

export function PortalPasswordForm() {
  const [state, action, pending] = useActionState(portalPasswordAction, null);
  return (
    <form action={action} className="portal-form">
      <label className="field"><span>Mot de passe actuel (ou provisoire)</span><PasswordInput name="current" required autoComplete="current-password" /></label>
      <label className="field"><span>Nouveau mot de passe</span><PasswordInput name="password" required minLength={8} autoComplete="new-password" /></label>
      <label className="field"><span>Confirmation</span><PasswordInput name="confirm" required minLength={8} autoComplete="new-password" /></label>
      {state?.error && <p className="form-error" role="alert">{state.error}</p>}
      <button className="btn btn-primary" disabled={pending}>{pending ? "Enregistrement…" : "Enregistrer mon mot de passe"}</button>
    </form>
  );
}
