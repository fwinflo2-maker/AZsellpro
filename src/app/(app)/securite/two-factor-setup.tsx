"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Copy, KeyRound, ScanLine } from "lucide-react";
import { QrCode } from "@/components/qr-code";
import { startTwoFactorSetupAction, confirmTwoFactorAction } from "./actions";
import { Spinner } from "@/components/spinner";

const input = { width: "100%", padding: "10px 12px", borderRadius: 9, border: "1px solid var(--line)", background: "var(--surface)", font: "inherit", fontSize: 13, color: "var(--ink)" } as const;

/** Écran de configuration 2FA obligatoire (profil l'exigeant — PROMPT D §1). */
export function TwoFactorSetup({ userName }: { userName: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [setup, setSetup] = useState<{ secret: string; otpauthUrl: string } | null>(null);
  const [code, setCode] = useState("");
  const [backupCodes, setBackupCodes] = useState<string[] | null>(null);

  function begin() {
    setError(null);
    startTransition(async () => {
      const res = await startTwoFactorSetupAction();
      if (!res.ok) setError(res.error ?? "Erreur.");
      else setSetup({ secret: String(res.data?.secret), otpauthUrl: String(res.data?.otpauthUrl) });
    });
  }

  function confirm() {
    setError(null);
    startTransition(async () => {
      const res = await confirmTwoFactorAction(code);
      if (!res.ok) setError(res.error ?? "Erreur.");
      else {
        setBackupCodes((res.data?.backupCodes as string[]) ?? null);
        setSetup(null);
        router.refresh();
      }
    });
  }

  const stepTitle = { margin: "0 0 6px", fontSize: 12.5, fontWeight: 700, color: "var(--ink)" } as const;
  const stepBody = { margin: "0 0 10px", fontSize: 12, color: "var(--muted)", lineHeight: 1.5 } as const;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14, textAlign: "left" }}>
      <p style={{ margin: 0, color: "var(--muted)", fontSize: 12.5 }}>
        Connecté en tant que <b style={{ color: "var(--ink-2)" }}>{userName}</b>. Votre profil exige la double authentification pour protéger l&apos;accès à l&apos;ERP.
      </p>
      {error && <p className="form-error" style={{ margin: 0 }}>{error}</p>}

      {!setup && !backupCodes && (
        <button className="btn btn-primary" onClick={begin} disabled={pending}>
          <KeyRound size={15} /> {pending ? <><Spinner size={13} /> Génération…</> : "Configurer la double authentification"}
        </button>
      )}

      {setup && (
        <>
          <div style={{ background: "var(--surface-2)", border: "1px solid var(--line)", borderRadius: 12, padding: 16 }}>
            <p style={stepTitle}><ScanLine size={14} style={{ verticalAlign: -2, marginRight: 6, color: "var(--accent-strong)" }} />1. Scannez ce code QR</p>
            <p style={stepBody}>
              Avec Google Authenticator, Aegis, Microsoft Authenticator ou tout autre applicatif TOTP.
            </p>
            <div style={{ display: "flex", justifyContent: "center", padding: "10px 0 4px" }}>
              <div style={{ background: "#ffffff", padding: 10, borderRadius: 12, display: "inline-block", border: "1px solid var(--line)" }}>
                <QrCode value={setup.otpauthUrl} size={184} />
              </div>
            </div>
            <p style={{ ...stepBody, marginTop: 10, textAlign: "center", color: "var(--muted)" }}>
              Compte : <b style={{ color: "var(--ink-2)" }}>{setup.otpauthUrl.split("secret=")[0].replace("otpauth://totp/", "").replace(/%40/g, "@")}</b>
            </p>

            <p style={{ ...stepTitle, marginTop: 14 }}>2. Ou saisissez cette clé manuellement</p>
            <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
              <code style={{ flex: 1, fontSize: 13, letterSpacing: 1.5, color: "var(--ink)", background: "var(--surface)", padding: "8px 12px", borderRadius: 8, border: "1px solid var(--line)", wordBreak: "break-all" }}>{setup.secret}</code>
              <button type="button" className="icon-btn" title="Copier la clé" onClick={() => navigator.clipboard?.writeText(setup.secret)}><Copy size={14} /></button>
            </div>

            <p style={{ ...stepTitle, marginTop: 14 }}>3. Saisissez le code affiché (6 chiffres)</p>
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <input style={input} placeholder="123456" inputMode="numeric" autoFocus value={code} onChange={(e) => setCode(e.target.value)} />
            <button className="btn btn-primary" onClick={confirm} disabled={pending || code.length < 6}>{pending ? <><Spinner size={13} /> …</> : "Activer"}</button>
          </div>
        </>
      )}

      {backupCodes && (
        <>
          <div style={{ background: "var(--green-soft)", border: "1px solid rgb(18 128 92 / 25%)", borderRadius: 12, padding: 14 }}>
            <p style={{ margin: "0 0 8px", fontSize: 12.5, fontWeight: 700, color: "var(--green)" }}>
              2FA activée. Codes de secours (affichés une seule fois) :
            </p>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
              {backupCodes.map((c) => (
                <code key={c} style={{ fontSize: 12, background: "var(--surface)", padding: "4px 8px", borderRadius: 6, color: "var(--ink-2)", border: "1px solid var(--line)" }}>{c}</code>
              ))}
            </div>
          </div>
          <button className="btn btn-primary" onClick={() => router.refresh()}>Continuer</button>
        </>
      )}
    </div>
  );
}
