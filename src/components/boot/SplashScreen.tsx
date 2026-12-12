"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import fr from "@/i18n/fr.json";
import { splashConfig } from "@/splash.config";
import { useBootSequence, type BootStep } from "@/hooks/useBootSequence";
import {
  canSkipIntro,
  readAgencyBranding,
  recordSplashOpen,
  type AgencyBranding,
} from "@/lib/platform";
import BootCanvas from "@/components/boot/BootCanvas";
import HoloCore from "@/components/boot/HoloCore";
import ErpScene3D from "@/components/three/ErpScene3D";
import "./splash.css";

const T = fr.boot;

/* ── Petit utilitaire : texte révélé progressivement ────────────────────── */

function Typed({ text, speed = 14 }: { text?: string; speed?: number }) {
  const [n, setN] = useState(0);
  const [prevText, setPrevText] = useState(text);
  // Réinitialisation pendant le render (pattern officiel React).
  if (prevText !== text) {
    setPrevText(text);
    setN(0);
  }
  useEffect(() => {
    if (!text) return;
    const t = setInterval(() => {
      setN((v) => {
        if (v >= text.length) {
          clearInterval(t);
          return v;
        }
        return v + 1;
      });
    }, speed);
    return () => clearInterval(t);
  }, [text, speed]);
  if (!text) return null;
  const done = n >= text.length;
  return (
    <span>
      {text.slice(0, n)}
      {!done && <span className="sp-log__caret" aria-hidden="true" />}
    </span>
  );
}

/* ── Ligne de console ──────────────────────────────────────────────────── */

const STATUS_MARK: Record<string, string> = {
  pending: "···",
  running: "▸▸",
  ok: "[OK]",
  warning: "[!!]",
  error: "[XX]",
};

function LogLine({ step, index }: { step: BootStep; index: number }) {
  return (
    <div className={`sp-log sp-log--${step.status}${step.status === "pending" ? " sp-log--pending" : ""}`}>
      <span className="sp-log__time">{String(index + 1).padStart(2, "0")}</span>
      <span className="sp-log__label">
        {STATUS_MARK[step.status]} {step.label}
      </span>
      <span className="sp-log__detail">
        {step.status !== "pending" && <Typed text={step.detail} />}
      </span>
    </div>
  );
}

/* ── Logo : particules convergentes + glitch + balayage ────────────────── */

function BootLogo({ formed, branding }: { formed: boolean; branding: AgencyBranding }) {
  const particles = useMemo(
    () =>
      Array.from({ length: 26 }, (_, i) => {
        const angle = (i / 26) * Math.PI * 2;
        const dist = 90 + ((i * 53) % 140);
        const fixed = (value: number) => Number(value.toFixed(2));
        return {
          cx: fixed(50 + Math.cos(angle) * dist * 0.9),
          cy: fixed(50 + Math.sin(angle) * dist * 0.55),
          dx: `${fixed(Math.cos(angle) * dist)}px`,
          dy: `${fixed(Math.sin(angle) * dist)}px`,
          r: 0.8 + ((i * 7) % 10) / 8,
          delay: (i % 9) * 0.06,
        };
      }),
    [],
  );
  return (
    <div className={`sp-logo${formed ? "" : " is-glitch"}`}>
      <svg className="sp-logo-particles" viewBox="0 0 100 100" aria-hidden="true">
        {particles.map((p, i) => (
          <circle
            key={i}
            cx={p.cx}
            cy={p.cy}
            r={p.r}
            style={
              {
                "--dx": p.dx,
                "--dy": p.dy,
                animationDelay: `${p.delay}s`,
              } as CSSProperties
            }
          />
        ))}
      </svg>
      <div className="sp-logo__mark">
        {branding.clientLogo && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={branding.clientLogo} alt="" className="sp-logo__glyph" style={{ width: "1.4em", height: "1.4em", objectFit: "contain" }} />
        )}
        {/* Logo AZsellpro+ (identité visuelle) affiché à l'ouverture. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="/logo-header.png"
          alt="AZsellpro+ — Gestion commerciale et comptable"
          className="sp-logo__brand"
          width={680}
          height={173}
        />
      </div>
      <div className="sp-logo__tag">{T.readyTag} · {splashConfig.branding.protocol}</div>
      <div className="sp-logo__agency">{branding.agencyName}</div>
      {!formed && <div className="sp-logo__sweep" aria-hidden="true" />}
    </div>
  );
}

/* ── Barre de progression segmentée ────────────────────────────────────── */

function ProgressBar({ progress, lit, total }: { progress: number; lit: number; total: number }) {
  const segments = 24;
  const litSegments = total > 0 ? Math.round((lit / total) * segments) : 0;
  return (
    <div className="sp-progress">
      <div className="sp-progress__row">
        <span>{T.consoleTitle}</span>
        <span className="sp-progress__pct">{String(Math.round(progress)).padStart(3, "0")}%</span>
      </div>
      <div
        className="sp-bar"
        style={{ "--p": progress } as CSSProperties}
        role="progressbar"
        aria-valuenow={Math.round(progress)}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        <div className="sp-bar__fill" />
        <div className="sp-bar__segments">
          {Array.from({ length: segments }, (_, i) => (
            <i key={i} className={i < litSegments ? "is-lit" : ""} />
          ))}
        </div>
        <div className="sp-bar__trail" />
      </div>
    </div>
  );
}

/* ── Pied de page ──────────────────────────────────────────────────────── */

function Footer({
  offline,
  showSkip,
  branding,
}: {
  offline: boolean;
  showSkip: boolean;
  branding: AgencyBranding;
}) {
  const [now, setNow] = useState("");
  useEffect(() => {
    const fmt = () =>
      new Date().toLocaleTimeString("fr-FR", { hour12: false });
    const t0 = setTimeout(() => setNow(fmt()), 0);
    const t = setInterval(() => setNow(fmt()), 1000);
    return () => {
      clearTimeout(t0);
      clearInterval(t);
    };
  }, []);
  return (
    <footer className="sp-footer">
      <div className="sp-footer__left">
        <span>{T.version.replace("{version}", splashConfig.branding.version)}</span>
        <span className="sp-footer__agency">{T.agency.replace("{agency}", branding.agencyName)}</span>
        <span className="sp-footer__enc"><i />{T.encrypted}</span>
      </div>
      <div className="sp-footer__right">
        {offline ? (
          <span className="sp-footer__mode">{T.offlineMode}</span>
        ) : (
          <span className="sp-footer__mode sp-footer__mode--online">{T.onlineMode}</span>
        )}
        <span className="sp-footer__clock">{now}</span>
        {showSkip && <span>{T.skipHint}</span>}
      </div>
    </footer>
  );
}

/* ── Écran d'erreur critique ───────────────────────────────────────────── */

function buildDiagnostic(steps: BootStep[], failed?: BootStep): string {
  return [
    T.error.diagTitle,
    `date: ${new Date().toISOString()}`,
    `version: ${splashConfig.branding.version}`,
    `scenario: navigateur simulé`,
    "",
    ...steps.map((s) => `${s.status.padEnd(7)} ${s.id.padEnd(11)} ${s.label}${s.detail ? ` — ${s.detail}` : ""}`),
    failed ? `\nECHEC CRITIQUE: ${failed.id} (${failed.label})` : "",
  ].join("\n");
}

function BootError({ failed, steps, onRetry }: { failed?: BootStep; steps: BootStep[]; onRetry: () => void }) {
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const [diagnostic, setDiagnostic] = useState("");

  useEffect(() => {
    const t = setTimeout(() => setDiagnostic(buildDiagnostic(steps, failed)), 0);
    return () => clearTimeout(t);
  }, [steps, failed]);

  const copy = useCallback(async () => {
    let success = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(diagnostic);
        success = true;
      }
    } catch {
      // Fall back to the browser's legacy clipboard command below.
    }
    if (!success) {
      const ta = document.createElement("textarea");
      ta.value = diagnostic;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      try {
        document.body.appendChild(ta);
        ta.select();
        success = document.execCommand("copy");
      } catch {
        success = false;
      } finally {
        ta.remove();
      }
    }
    setCopied(success);
    setCopyFailed(!success);
    if (success) window.setTimeout(() => setCopied(false), 2000);
  }, [diagnostic]);

  return (
    <div className="sp-error" role="alert">
      <div className="sp-error__code">ERR</div>
      <div className="sp-error__title">{T.error.title}</div>
      <div className="sp-error__sub">{T.error.subtitle}</div>
      <div className="sp-error__sub">{T.error.criticalHint}</div>
      {failed && <div className="sp-error__step">{failed.label}</div>}
      <div className="sp-error__actions">
        <button type="button" className="sp-btn" onClick={onRetry}>{T.error.retry}</button>
        <button type="button" className="sp-btn sp-btn--ghost" onClick={copy}>
          {copied ? T.error.copied : T.error.copy}
        </button>
      </div>
      {copyFailed && <div className="sp-error__sub" role="status">{T.error.copyFailed}</div>}
      <pre className="sp-error__diag">{diagnostic}</pre>
    </div>
  );
}

/* ── Particules de dissolution (sortie) ────────────────────────────────── */

function Dissolve() {
  // PRNG déterministe (pur) — positions stables d'un rendu à l'autre.
  const parts = useMemo(
    () =>
      Array.from({ length: 48 }, (_, i) => {
        const rnd = (k: number) => {
          const x = Math.sin(i * 127.1 + k * 311.7) * 43758.5453;
          return x - Math.floor(x);
        };
        const angle = rnd(1) * Math.PI * 2;
        const dist = 120 + rnd(2) * 380;
        const fixed = (value: number) => Number(value.toFixed(2));
        return {
          left: `${fixed(50 + (rnd(3) - 0.5) * 90)}%`,
          top: `${fixed(45 + (rnd(4) - 0.5) * 70)}%`,
          dx: `${fixed(Math.cos(angle) * dist)}px`,
          dy: `${fixed(Math.sin(angle) * dist)}px`,
          delay: fixed(rnd(5) * 0.5),
          color: i % 4 === 0 ? "var(--sp-amber)" : i % 3 === 0 ? "var(--sp-blue)" : "var(--sp-cyan)",
        };
      }),
    [],
  );
  return (
    <div className="sp-dissolve" aria-hidden="true">
      {parts.map((p, i) => (
        <i
          key={i}
          style={{
            left: p.left,
            top: p.top,
            background: p.color,
            boxShadow: `0 0 8px ${p.color}`,
            animationDelay: `${p.delay}s`,
            "--dx": p.dx,
            "--dy": p.dy,
          } as CSSProperties}
        />
      ))}
    </div>
  );
}

/* ── Composant principal ───────────────────────────────────────────────── */

export default function SplashScreen({
  onComplete,
  forceReducedMotion = false,
}: {
  onComplete?: () => void;
  /** Force la version « mouvement réduit » (page de démo). */
  forceReducedMotion?: boolean;
}) {
  const [reducedMotionMedia, setReducedMotionMedia] = useState(false);
  const [openIndex, setOpenIndex] = useState(1);
  const [formed, setFormed] = useState(false);
  /** Faux si WebGL est indisponible : l'hologramme 2D (HoloCore) prend le relais. */
  const [has3d, setHas3d] = useState(true);
  const on3dUnavailable = useCallback(() => setHas3d(false), []);
  const [branding, setBranding] = useState<AgencyBranding>({
    agencyName: splashConfig.branding.defaultAgency,
    clientLogo: null,
  });
  const boot = useBootSequence(onComplete);
  const { skip } = boot;

  useEffect(() => {
    const t = window.setTimeout(() => setBranding(readAgencyBranding()), 0);
    return () => window.clearTimeout(t);
  }, []);

  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const t = setTimeout(() => setReducedMotionMedia(mq.matches), 0);
    const onChange = (e: MediaQueryListEvent) => setReducedMotionMedia(e.matches);
    mq.addEventListener("change", onChange);
    return () => {
      clearTimeout(t);
      mq.removeEventListener("change", onChange);
    };
  }, []);

  const reducedMotion = reducedMotionMedia || forceReducedMotion;

  const recordedRef = useRef(false);
  useEffect(() => {
    if (!recordedRef.current) {
      recordedRef.current = true;
      const id = recordSplashOpen();
      const t0 = setTimeout(() => setOpenIndex(id), 0);
      return () => clearTimeout(t0);
    }
  }, []);

  useEffect(() => {
    const t = setTimeout(() => setFormed(true), reducedMotion ? 300 : 2500);
    return () => clearTimeout(t);
  }, [reducedMotion]);

  // Touche Échap : passe l'intro dès la 2e ouverture du jour.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && canSkipIntro(openIndex)) skip();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [openIndex, skip]);

  if (boot.phase === "done") return null;

  const exiting = boot.phase === "exiting";
  const litSteps = boot.steps.filter((s) => s.status !== "pending").length;
  const skipAllowed = canSkipIntro(openIndex);

  return (
    <div
      className={`splash${exiting ? " sp-exit" : ""}${reducedMotion ? " sp-reduced" : ""}`}
      role="status"
      aria-label="Chargement AZsellpro+"
    >
      {!reducedMotion && <BootCanvas reducedMotion={false} />}
      <div className="sp-vignette" />
      <div className="sp-glow" />
      <div className="sp-chromatic" />
      {has3d ? (
        <ErpScene3D
          theme="dark"
          className="sp-3d"
          progress={boot.progress}
          reducedMotion={reducedMotion}
          onUnavailable={on3dUnavailable}
        />
      ) : (
        !reducedMotion && <HoloCore />
      )}

      <BootLogo formed={formed || reducedMotion} branding={branding} />

      {boot.offline && boot.phase !== "error" && (
        <div className="sp-offline-banner">{T.offlineMode}</div>
      )}

      <ProgressBar progress={boot.progress} lit={litSteps} total={boot.steps.length} />

      <div className="sp-console">
        <div className="sp-console__head">
          <span className="sp-console__dot sp-console__dot--r" />
          <span className="sp-console__dot sp-console__dot--a" />
          <span className="sp-console__dot sp-console__dot--g" />
          {T.consoleTitle}
        </div>
        <div className="sp-console__body">
          {boot.steps.map((s, i) => (
            <LogLine key={s.id} step={s} index={i} />
          ))}
        </div>
      </div>

      <Footer
        offline={boot.offline}
        showSkip={skipAllowed && boot.phase === "booting"}
        branding={branding}
      />

      {boot.phase === "error" && (
        <BootError failed={boot.failedStep} steps={boot.steps} onRetry={boot.retry} />
      )}

      {exiting && <Dissolve />}
    </div>
  );
}
