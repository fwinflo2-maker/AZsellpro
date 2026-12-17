"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { ArrowRight, Eye, EyeOff, Loader2, Lock, User } from "lucide-react";
import { BrandLoader } from "@/components/brand-loader";
import { playSound, queueWelcome, unlockSounds } from "@/lib/login-sounds";

function LoginFormInner() {
  const router = useRouter();
  const params = useSearchParams();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPwd, setShowPwd] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [redirecting, setRedirecting] = useState(false);
  const [twoFactor, setTwoFactor] = useState(false);
  const [totpCode, setTotpCode] = useState("");

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    unlockSounds();
    setLoading(true);
    setError("");
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(twoFactor ? { code: totpCode } : { email, password }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Connexion impossible.");
        playSound("echec").catch(() => {});
        setLoading(false);
        return;
      }
      if (data.twoFactorRequired) {
        setTwoFactor(true);
        setLoading(false);
        return;
      }
      setRedirecting(true);
      queueWelcome();
      // Poste desktop : enregistre l'appareil pour la synchro hors ligne (échec silencieux).
      if (!data.superadmin && !data.portal) {
        const az = (window as unknown as { azElectron?: { deviceLogin: (i: { email: string; password: string; code?: string }) => Promise<unknown> } }).azElectron;
        if (az) {
          await Promise.race([
            az.deviceLogin({ email, password, code: totpCode || undefined }).catch(() => null),
            new Promise((r) => setTimeout(r, 6000)),
          ]);
        }
      }
      if (data.superadmin) {
        router.replace("/superadmin");
      } else if (data.portal) {
        router.replace(data.mustChangePassword ? "/portail/mot-de-passe" : "/portail");
      } else if (data.mustChangePassword) {
        router.replace("/changer-mot-de-passe");
      } else {
        router.replace(params.get("next") ?? "/espace");
      }
      router.refresh();
    } catch {
      setError("Serveur injoignable. Réessayez.");
      playSound("echec").catch(() => {});
      setLoading(false);
    }
  }

  return (
    <form onSubmit={submit} className="login-auth" style={{ display: "flex", flexDirection: "column" }}>
      {redirecting && <BrandLoader label="Ouverture de votre espace…" />}
      {twoFactor ? (
        <div className="f-dark">
          <label htmlFor="totp">Code de vérification</label>
          <div className="f-control">
            <Lock size={15} />
            <input
              id="totp" type="text" required autoComplete="one-time-code" autoFocus
              placeholder="123456 ou code de secours"
              value={totpCode} onChange={(e) => setTotpCode(e.target.value)}
              inputMode="numeric"
            />
          </div>
          <p style={{ margin: "6px 0 0", fontSize: 11, color: "var(--muted)" }}>
            Code de votre application d&apos;authentification, ou un code de secours.
          </p>
        </div>
      ) : (
        <>
          <div className="f-dark">
            <label htmlFor="email">Pseudo ou identifiant</label>
            <div className="f-control">
              <User size={15} />
              <input
                id="email" type="text" required autoComplete="username" autoCapitalize="none" spellCheck={false} autoFocus
                placeholder="Votre pseudo"
                value={email} onChange={(e) => setEmail(e.target.value)}
              />
            </div>
          </div>

          <div className="f-dark">
            <label htmlFor="password">Mot de passe</label>
            <div className="f-control">
              <Lock size={15} />
              <input
                id="password" type={showPwd ? "text" : "password"} required autoComplete="current-password"
                placeholder="••••••••••"
                value={password} onChange={(e) => setPassword(e.target.value)}
              />
              <button type="button" className="f-eye" onClick={() => setShowPwd((v) => !v)} aria-label={showPwd ? "Masquer le mot de passe" : "Afficher le mot de passe"}>
                {showPwd ? <EyeOff size={15} /> : <Eye size={15} />}
              </button>
            </div>
          </div>
        </>
      )}

      {error && <div className="login-error" role="alert">{error}</div>}

      <button type="submit" className="btn-login" disabled={loading}>
        {loading ? <Loader2 size={16} className="spin" /> : <>Accéder à la plateforme <ArrowRight size={16} /></>}
      </button>
    </form>
  );
}

export function LoginForm() {
  return (
    <Suspense>
      <LoginFormInner />
    </Suspense>
  );
}
