"use client";

import { askConfirm, askText } from "@/lib/dialogs";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Copy, KeyRound, MonitorSmartphone, ShieldCheck, ShieldOff, Trash2 } from "lucide-react";
import { QrCode } from "@/components/qr-code";
import { Spinner } from "@/components/spinner";
import {
  startTwoFactorSetupAction, confirmTwoFactorAction, disableTwoFactorAction,
  regenerateBackupCodesAction, revokeOwnSessionAction, revokeOtherSessionsAction,
} from "./actions";

interface SessionRow { id: string; ip: string; userAgent: string; createdAt: string; lastSeenAt: string; current: boolean; revoked: boolean }
interface Props {
  totpEnabled: boolean;
  backupCodesCount: number;
  mustSetup: boolean;
  twoFactorRequiredByRole: boolean;
  restrictions: { hoursStart: string; hoursEnd: string; ips: string };
  sessions: SessionRow[];
  policy: { minLength: number; maxAgeDays: number; complexity: string };
}

const input = { width: "100%", padding: "9px 11px", borderRadius: 9, border: "1px solid var(--line)", background: "var(--surface)", font: "inherit", fontSize: 13, color: "var(--ink)" } as const;

export function SecuriteClient(props: Props) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  // 2FA state
  const [setup, setSetup] = useState<{ secret: string; otpauthUrl: string } | null>(null);
  const [code, setCode] = useState("");
  const [backupCodes, setBackupCodes] = useState<string[] | null>(null);
  const [disableCode, setDisableCode] = useState("");
  const [showDisable, setShowDisable] = useState(false);

  function run(fn: () => Promise<{ ok: boolean; error?: string; data?: Record<string, unknown> }>, onOk?: (d?: Record<string, unknown>) => void) {
    setError(null); setNotice(null);
    startTransition(async () => {
      const res = await fn();
      if (!res.ok) setError(res.error ?? "Erreur.");
      else { setNotice("OK."); onOk?.(res.data); router.refresh(); }
    });
  }

  const activeSessions = props.sessions.filter((s) => !s.revoked);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
      {error && <p className="form-error">{error}</p>}
      {notice && <p style={{ color: "var(--green)", fontSize: 12.5, fontWeight: 600 }}>{notice}</p>}
      {props.mustSetup && (
        <div className="card" style={{ borderColor: "var(--amber, #d97706)", background: "var(--amber-soft, #fffbeb)" }}>
          <p style={{ margin: 0, fontSize: 13, fontWeight: 600, color: "var(--amber, #b45309)" }}>
            Votre profil exige la double authentification — configurez-la ci-dessous pour continuer.
          </p>
        </div>
      )}

      {/* ─── Double authentification ─── */}
      <section className="card">
        <header className="card-head">
          <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
            {props.totpEnabled ? <ShieldCheck size={18} style={{ color: "var(--green)" }} /> : <ShieldOff size={18} style={{ color: "var(--muted)" }} />}
            <div>
              <h2>Double authentification (2FA)</h2>
              <p>Code temporaire depuis votre application d&apos;authentification (Google Authenticator, Aegis…).</p>
            </div>
          </div>
          <span className={`pill ${props.totpEnabled ? "green" : "gray"}`}><i />{props.totpEnabled ? "Active" : "Inactive"}</span>
        </header>
        <div className="card-body" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          {props.twoFactorRequiredByRole && !props.totpEnabled && (
            <p style={{ margin: 0, fontSize: 12.5, color: "var(--amber, #b45309)" }}>
              Votre profil rend la 2FA obligatoire — elle vous sera demandée à chaque connexion.
            </p>
          )}

          {!props.totpEnabled && !setup && (
            <div>
              <button className="btn btn-primary btn-sm" disabled={pending}
                onClick={() => run(() => startTwoFactorSetupAction(), (d) => setSetup({ secret: String(d?.secret), otpauthUrl: String(d?.otpauthUrl) }))}>
                {pending ? <Spinner size={14} /> : <KeyRound size={14} />} Activer la 2FA
              </button>
            </div>
          )}

          {setup && !props.totpEnabled && (
            <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
              <div className="card" style={{ padding: 16, border: "1px solid var(--line-strong, #c7d2e8)", background: "var(--surface)" }}>
                <p style={{ margin: "0 0 6px", fontSize: 13, fontWeight: 700, color: "var(--ink)" }}>
                  1. Scannez ce code QR avec votre application d&apos;authentification
                </p>
                <p style={{ margin: "0 0 12px", fontSize: 12, color: "var(--muted)" }}>
                  Google Authenticator, Aegis, Microsoft Authenticator ou tout applicatif TOTP.
                </p>
                <div style={{ display: "flex", justifyContent: "center", padding: "4px 0 12px" }}>
                  <QrCode value={setup.otpauthUrl} size={184} />
                </div>
                <p style={{ margin: "0 0 4px", fontSize: 12, fontWeight: 700, color: "var(--ink)" }}>
                  2. Ou saisissez cette clé manuellement
                </p>
                <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                  <code style={{ flex: 1, fontSize: 13, letterSpacing: 1.5, background: "var(--bg, #f7f9fc)", padding: "8px 12px", borderRadius: 8, border: "1px solid var(--line)", color: "var(--ink)", wordBreak: "break-all" }}>{setup.secret}</code>
                  <button className="icon-btn" title="Copier" onClick={() => navigator.clipboard?.writeText(setup.secret)}><Copy size={14} /></button>
                </div>
                <p style={{ margin: "14px 0 0", fontSize: 13, fontWeight: 700, color: "var(--ink)" }}>
                  3. Saisissez le code affiché pour confirmer
                </p>
              </div>
              <div style={{ display: "flex", gap: 8, maxWidth: 320 }}>
                <input style={input} placeholder="123456" inputMode="numeric" value={code} onChange={(e) => setCode(e.target.value)} autoFocus />
                <button className="btn btn-primary" disabled={pending || code.length < 6}
                  onClick={() => run(() => confirmTwoFactorAction(code), (d) => { setBackupCodes((d?.backupCodes as string[]) ?? null); setSetup(null); setCode(""); })}>
                  Confirmer
                </button>
                <button className="btn btn-secondary" onClick={() => { setSetup(null); setCode(""); }}>Annuler</button>
              </div>
            </div>
          )}

          {props.totpEnabled && (
            <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <p style={{ margin: 0, fontSize: 12.5, color: "var(--muted)" }}>
                {props.backupCodesCount} code(s) de secours restant(s).
              </p>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <button className="btn btn-secondary btn-sm" disabled={pending}
                  onClick={async () => {
                    const c = await askText("Code 2FA pour régénérer les codes de secours :");
                    if (!c) return;
                    run(() => regenerateBackupCodesAction(c), (d) => setBackupCodes((d?.backupCodes as string[]) ?? null));
                  }}>
                  {pending ? <Spinner size={13} /> : "Régénérer les codes de secours"}
                </button>
                {!showDisable ? (
                  <button className="btn btn-secondary btn-sm" style={{ color: "var(--red)" }} onClick={() => setShowDisable(true)}>
                    Désactiver la 2FA
                  </button>
                ) : (
                  <span style={{ display: "inline-flex", gap: 6, alignItems: "center" }}>
                    <input style={{ ...input, width: 140 }} placeholder="Code 2FA" value={disableCode} onChange={(e) => setDisableCode(e.target.value)} />
                    <button className="btn btn-primary btn-sm" disabled={pending || !disableCode}
                      onClick={() => run(() => disableTwoFactorAction(disableCode), () => { setShowDisable(false); setDisableCode(""); })}>
                      Confirmer
                    </button>
                    <button className="btn btn-secondary btn-sm" onClick={() => setShowDisable(false)}>Annuler</button>
                  </span>
                )}
              </div>
            </div>
          )}

          {backupCodes && (
            <div className="card" style={{ padding: 14, borderColor: "var(--green)", background: "var(--green-soft, #ecfdf5)" }}>
              <p style={{ margin: "0 0 8px", fontSize: 12.5, fontWeight: 600 }}>
                Codes de secours — affichés une seule fois, conservez-les en lieu sûr :
              </p>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                {backupCodes.map((c) => (
                  <code key={c} style={{ fontSize: 12, background: "var(--surface)", padding: "4px 8px", borderRadius: 6, border: "1px solid var(--line)" }}>{c}</code>
                ))}
              </div>
              <button className="btn btn-secondary btn-sm" style={{ marginTop: 10 }} onClick={() => setBackupCodes(null)}>J&apos;ai noté les codes</button>
            </div>
          )}
        </div>
      </section>

      {/* ─── Sessions ─── */}
      <section className="card">
        <header className="card-head">
          <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
            <MonitorSmartphone size={18} style={{ color: "var(--muted)" }} />
            <div>
              <h2>Sessions actives</h2>
              <p>Appareils connectés à votre compte. Une session révoquée est déconnectée immédiatement.</p>
            </div>
          </div>
          {activeSessions.length > 1 && (
            <button className="btn btn-secondary btn-sm" disabled={pending}
              onClick={async () => { if (await askConfirm("Révoquer toutes vos autres sessions ?")) run(() => revokeOtherSessionsAction()); }}>
              {pending ? <Spinner size={13} /> : "Tout révoquer sauf celle-ci"}
            </button>
          )}
        </header>
        <div className="table-wrap">
          <table className="tbl">
            <thead><tr><th>Appareil</th><th>IP</th><th>Ouverte le</th><th>Dernière activité</th><th /></tr></thead>
            <tbody>
              {props.sessions.map((s) => (
                <tr key={s.id} style={s.revoked ? { opacity: 0.5 } : undefined}>
                  <td className="cell-strong" style={{ fontSize: 12.5 }}>
                    {s.userAgent.slice(0, 60)}
                    {s.current && <span className="pill green" style={{ marginLeft: 8 }}><i />Celle-ci</span>}
                    {s.revoked && <span className="pill red" style={{ marginLeft: 8 }}><i />Révoquée</span>}
                  </td>
                  <td className="cell-muted num">{s.ip}</td>
                  <td className="cell-muted">{s.createdAt}</td>
                  <td className="cell-muted">{s.lastSeenAt}</td>
                  <td style={{ textAlign: "right" }}>
                    {!s.revoked && !s.current && (
                      <button className="icon-btn" title="Révoquer" disabled={pending}
                        onClick={() => run(() => revokeOwnSessionAction(s.id))}>
                        <Trash2 size={14} />
                      </button>
                    )}
                  </td>
                </tr>
              ))}
              {props.sessions.length === 0 && (
                <tr><td colSpan={5} style={{ textAlign: "center", padding: 24, color: "var(--muted)" }}>Aucune session enregistrée.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* ─── Restrictions & politique ─── */}
      <section className="card">
        <header className="card-head">
          <div>
            <h2>Restrictions &amp; politique</h2>
            <p>Valeurs appliquées à votre compte — modifiables par un administrateur.</p>
          </div>
        </header>
        <div className="table-wrap">
          <table className="tbl">
            <tbody>
              <tr><td className="cell-muted">Horaires de connexion</td><td className="cell-strong">{props.restrictions.hoursStart ? `${props.restrictions.hoursStart} → ${props.restrictions.hoursEnd}` : "Aucune restriction"}</td></tr>
              <tr><td className="cell-muted">Adresses IP autorisées</td><td className="cell-strong">{props.restrictions.ips || "Toutes"}</td></tr>
              <tr><td className="cell-muted">Longueur min. du mot de passe</td><td className="cell-strong num">{props.policy.minLength} caractères</td></tr>
              <tr><td className="cell-muted">Complexité</td><td className="cell-strong">{props.policy.complexity}</td></tr>
              <tr><td className="cell-muted">Durée de vie</td><td className="cell-strong">{props.policy.maxAgeDays > 0 ? `${props.policy.maxAgeDays} jours` : "Sans expiration"}</td></tr>
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
