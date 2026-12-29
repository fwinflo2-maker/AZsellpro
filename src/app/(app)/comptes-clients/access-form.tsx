"use client";

import { useEffect, useState, useTransition, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Copy, KeyRound, Power, Save, Wand2 } from "lucide-react";
import { Flash, fieldInput } from "@/components/window";
import { PasswordInput } from "@/components/password-input";
import { checkClientLoginAction, saveClientAccessAction, saveCounterBuyerAction, setClientAccessEnabledAction, suggestClientLoginAction, type AccountResult } from "./actions";

export function AccessForm({ accountId, access, suggestedLogin }: {
  accountId: string;
  access: { login: string; enabled: boolean; lastLoginAt: string | null } | null;
  suggestedLogin: string;
}) {
  const router = useRouter();
  const [login, setLogin] = useState(access?.login ?? suggestedLogin);
  const [password, setPassword] = useState("");
  const [mustChange, setMustChange] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [credentials, setCredentials] = useState<{ login: string; password: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [pending, startTransition] = useTransition();
  // Disponibilité de l'identifiant saisi, vérifiée après une courte pause.
  const [check, setCheck] = useState<{ login: string; problem: string | null } | null>(null);
  const typed = login.trim();
  const checked = check?.login === typed ? check : null;

  useEffect(() => {
    if (!typed) return;
    let current = true;
    const timer = setTimeout(() => {
      checkClientLoginAction(accountId, typed)
        .then((res) => { if (current) setCheck({ login: typed, problem: res.problem }); })
        .catch(() => {});
    }, 400);
    return () => { current = false; clearTimeout(timer); };
  }, [accountId, typed]);

  function suggest() {
    setError(null);
    startTransition(async () => {
      const res = await suggestClientLoginAction(accountId);
      if (!res.ok || !res.login) return setError(res.error ?? "Erreur.");
      setLogin(res.login);
    });
  }

  function run(action: () => Promise<AccountResult>, message: string) {
    setError(null);
    setNotice(null);
    setCredentials(null);
    startTransition(async () => {
      const res = await action();
      if (!res.ok) return setError(res.error ?? "Erreur.");
      setNotice(message);
      if (res.login && res.password) setCredentials({ login: res.login, password: res.password });
      setPassword("");
      router.refresh();
    });
  }

  function save(e: FormEvent) {
    e.preventDefault();
    // Champ vide : on garde le mot de passe existant ; premier accès : il est généré.
    run(() => saveClientAccessAction(accountId, { login, password: password || undefined, keepPassword: !password && !!access, mustChange }), "Accès enregistré.");
  }

  return (
    <form className="card win-form" onSubmit={save}>
      <header className="card-head"><div>
        <h2>Identifiants de connexion</h2>
        <p>{access
          ? `Accès ${access.enabled ? "actif" : "désactivé"} · ${access.lastLoginAt ? `dernière connexion le ${new Date(access.lastLoginAt).toLocaleString("fr-FR")}` : "jamais connecté"}`
          : "Ce client n'a pas encore d'accès."}</p>
      </div></header>
      <div className="card-body">
        <Flash notice={notice} error={error} />
        <label className="field"><span>Identifiant (pseudo ou e-mail) *</span>
          <input style={fieldInput} value={login} onChange={(e) => setLogin(e.target.value)} required autoComplete="off" />
        </label>
        <div style={{ display: "flex", justifyContent: "space-between", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <span role="status" style={{ fontSize: 12, color: checked ? (checked.problem ? "var(--red)" : "var(--green)") : "var(--muted)" }}>
            {!typed ? "" : !checked ? "Vérification…" : checked.problem ?? "Identifiant disponible"}
          </span>
          <button type="button" className="btn btn-secondary btn-sm" disabled={pending} onClick={suggest}><Wand2 size={14} /> Proposer un identifiant</button>
        </div>
        <label className="field"><span>{access ? "Nouveau mot de passe" : "Mot de passe"}</span>
          <PasswordInput value={password} onChange={(e) => setPassword(e.target.value)} minLength={8} autoComplete="new-password"
            placeholder={access ? "Laisser vide pour le conserver" : "Laisser vide pour en générer un"} />
        </label>
        <p className="cell-muted" style={{ margin: 0, fontSize: 11.5 }}>8 caractères au minimum, avec une lettre et un chiffre.</p>
        {password && (
          <label style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 12.5 }}>
            <input type="checkbox" checked={mustChange} onChange={(e) => setMustChange(e.target.checked)} />
            Le client devra le changer à sa première connexion
          </label>
        )}
        {credentials && (
          <div className="portal-credentials" role="status">
            <b>À transmettre au client (affiché une seule fois) :</b>
            <div>Identifiant : <code>{credentials.login}</code></div>
            <div>Mot de passe : <code>{credentials.password}</code></div>
            <div>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => {
                navigator.clipboard.writeText(`Identifiant : ${credentials.login}\nMot de passe : ${credentials.password}`)
                  .then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000); }).catch(() => {});
              }}><Copy size={14} /> {copied ? "Copié" : "Copier les identifiants"}</button>
            </div>
          </div>
        )}
      </div>
      <footer className="win-form-foot">
        {access && (
          <>
            <button type="button" className="btn btn-secondary" disabled={pending} onClick={() => run(() => setClientAccessEnabledAction(accountId, !access.enabled), access.enabled ? "Accès désactivé." : "Accès réactivé.")}>
              <Power size={14} /> {access.enabled ? "Désactiver" : "Réactiver"}
            </button>
            <button type="button" className="btn btn-secondary" disabled={pending} onClick={() => run(() => saveClientAccessAction(accountId, { login }), "Nouveau mot de passe généré.")}>
              <KeyRound size={14} /> Générer un mot de passe
            </button>
          </>
        )}
        <button type="submit" className="btn btn-primary" disabled={pending || !!checked?.problem}><Save size={14} /> {access ? "Enregistrer" : "Créer l'accès"}</button>
      </footer>
    </form>
  );
}

export function BuyerForm({ accountId, name, phone }: { accountId: string; name: string; phone: string }) {
  const router = useRouter();
  const [nameV, setName] = useState(name);
  const [phoneV, setPhone] = useState(phone);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  return (
    <form className="card win-form" onSubmit={(e) => {
      e.preventDefault();
      setError(null);
      setNotice(null);
      startTransition(async () => {
        const res = await saveCounterBuyerAction(accountId, { name: nameV, phone: phoneV });
        if (!res.ok) return setError(res.error ?? "Erreur.");
        setNotice("Informations enregistrées.");
        router.refresh();
      });
    }}>
      <header className="card-head"><div><h2>Informations</h2><p>Reprises sur les factures et les reçus.</p></div></header>
      <div className="card-body">
        <Flash notice={notice} error={error} />
        <label className="field"><span>Nom et prénom *</span><input style={fieldInput} value={nameV} onChange={(e) => setName(e.target.value)} required /></label>
        <label className="field"><span>Téléphone</span><input style={fieldInput} type="tel" value={phoneV} onChange={(e) => setPhone(e.target.value)} /></label>
      </div>
      <footer className="win-form-foot"><button type="submit" className="btn btn-primary" disabled={pending}><Save size={14} /> Enregistrer</button></footer>
    </form>
  );
}
