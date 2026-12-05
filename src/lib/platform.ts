import { splashConfig } from "@/splash.config";

/**
 * Couche d'abstraction plateforme — SEUL fichier autorisé à connaître Electron / Tauri.
 *
 * - Dans Electron (application Windows) : écoute le pont preload `window.azElectron.onBootStep`
 *   émis par le processus principal Electron au format `{ id, label, status, detail }`.
 * - Dans Tauri : écoute l'événement `app://boot-step` émis par le noyau Rust.
 * - Dans le navigateur : exécute une séquence de démarrage simulée avec des
 *   délais réalistes, pilotable via `setBootScenario()` (page /dev/splash).
 *
 * Les composants ne doivent JAMAIS importer `electron` ou `@tauri-apps/api` directement.
 */

export interface ElectronBootBridge {
  onBootStep?: (callback: (event: BootStepEvent) => void) => (() => void) | void;
  getBootInfo?: () => Promise<{ platform?: string; appVersion?: string }>;
}

declare global {
  interface Window {
    azElectron?: ElectronBootBridge;
  }
}

export type BootStepStatus = "running" | "ok" | "warning" | "error";

/** Événement brut émis par le noyau (Tauri) ou la simulation navigateur. */
export interface BootStepEvent {
  id: string;
  /** Libellé fourni par le noyau ; ignoré côté UI (i18n fait foi). */
  label?: string;
  status: BootStepStatus;
  /** Détail technique optionnel (latence, chemins, codes d'erreur…). */
  detail?: string;
}

export type BootScenario = "online" | "offline" | "error";

export interface AgencyBranding {
  agencyName: string;
  clientLogo: string | null;
}

/* ── Détection d'environnement ─────────────────────────────────────────── */

export function isElectron(): boolean {
  if (typeof window === "undefined") return false;
  return Boolean(window.azElectron);
}

export function isTauri(): boolean {
  if (typeof window === "undefined") return false;
  return "__TAURI_INTERNALS__" in window || "__TAURI__" in window;
}

export function isDesktop(): boolean {
  return isElectron() || isTauri();
}

/* ── Scénario de démonstration (navigateur uniquement) ─────────────────── */

let scenario: BootScenario = "online";

export function setBootScenario(s: BootScenario): void {
  scenario = s;
}

export function getBootScenario(): BootScenario {
  return scenario;
}

/* ── Séquence de démarrage simulée ─────────────────────────────────────── */

const STEP_DEFS: { id: string; base: number; jitter: number }[] = [
  { id: "kernel", base: 650, jitter: 250 },
  { id: "sqlite", base: 800, jitter: 300 },
  { id: "migrations", base: 700, jitter: 250 },
  { id: "session", base: 600, jitter: 200 },
  { id: "api", base: 900, jitter: 400 },
  { id: "sync", base: 1000, jitter: 400 },
  { id: "plan", base: 800, jitter: 300 },
  { id: "ready", base: 450, jitter: 150 },
];

function scenarioOutcome(stepId: string): { status: BootStepStatus; detail?: string } {
  switch (scenario) {
    case "offline":
      if (stepId === "api") return { status: "warning", detail: "api-unreachable" };
      if (stepId === "sync") return { status: "warning", detail: "offline-queue" };
      return { status: "ok" };
    case "error":
      // Étape critique en échec : la session ne peut pas être restaurée.
      if (stepId === "session") return { status: "error", detail: "session-corrupt" };
      return { status: "ok" };
    default:
      return { status: "ok" };
  }
}

/**
 * Abonnement aux étapes de démarrage.
 * Retourne une fonction de désabonnement (nettoie timers et écoute Tauri).
 */
export function onBootStep(callback: (event: BootStepEvent) => void): () => void {
  if (isElectron() && typeof window.azElectron?.onBootStep === "function") {
    const unsub = window.azElectron.onBootStep(callback);
    return typeof unsub === "function" ? unsub : () => undefined;
  }
  if (isTauri()) {
    let cancelled = false;
    let unlisten: (() => void) | undefined;
    // L'import différé garde l'API Tauri hors de l'exécution navigateur.
    const specifier = "@tauri-apps/api" + "/event";
    void import(specifier)
      .then(async (mod) => {
        const { listen } = mod as typeof import("@tauri-apps/api/event");
        const fn = await listen<BootStepEvent>("app://boot-step", (e) => {
          if (!cancelled) callback(e.payload);
        });
        if (cancelled) fn();
        else unlisten = fn;
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        console.error("[AZsellpro+] Impossible d'écouter app://boot-step.", error);
        for (const step of STEP_DEFS) {
          callback({
            id: step.id,
            status: "error",
            detail: "tauri-listener-unavailable",
          });
        }
      });
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }
  return runSimulatedBoot(callback);
}

function runSimulatedBoot(callback: (event: BootStepEvent) => void): () => void {
  let cancelled = false;
  const timers: ReturnType<typeof setTimeout>[] = [];
  const later = (fn: () => void, ms: number) => {
    const t = setTimeout(() => {
      if (!cancelled) fn();
    }, ms);
    timers.push(t);
  };

  void (async () => {
    let elapsed = 0;
    for (const def of STEP_DEFS) {
      const duration = def.base + Math.random() * def.jitter;
      later(() => callback({ id: def.id, status: "running" }), elapsed);
      elapsed += duration * 0.35;
      const outcome = scenarioOutcome(def.id);
      later(() => {
        const detail = outcome.status === "ok" ? simulatedDetail(def.id) : outcome.detail;
        callback({ id: def.id, status: outcome.status, detail });
        if (outcome.status === "ok") playBootSound("step");
      }, elapsed);
      elapsed += duration * 0.65;
      // Petit temps mort entre les étapes pour un rendu "machine" naturel.
      elapsed += 60 + Math.random() * 120;
    }
  })();

  return () => {
    cancelled = true;
    timers.forEach(clearTimeout);
  };
}

/** Détails réalistes affichés dans la console pour les étapes réussies. */
function simulatedDetail(stepId: string): string | undefined {
  switch (stepId) {
    case "kernel":
      return "kernel-ok";
    case "sqlite":
      return `sqlite-ok:${42 + Math.floor(Math.random() * 30)}`;
    case "migrations":
      return `migrations-ok:${12 + Math.floor(Math.random() * 8)}`;
    case "session":
      return `session-ok:${1 + Math.floor(Math.random() * 3)}:${40 + Math.floor(Math.random() * 80)}`;
    case "api":
      return `api-ok:${18 + Math.floor(Math.random() * 60)}`;
    case "sync":
      return scenario === "offline"
        ? undefined
        : `sync-ok:${Math.floor(Math.random() * 12)}`;
    case "plan":
      return `plan-ok:${1850 + Math.floor(Math.random() * 400)}`;
    default:
      return undefined;
  }
}

/* ── Marque blanche (agence + logo client) ─────────────────────────────── */

const BRANDING_KEY = "azsellpro.local-branding";

function readProfileAgencyName(): string | undefined {
  if (typeof document === "undefined") return undefined;
  const raw = document.cookie.match(/(?:^|;\s*)azp_profile=([^;]+)/)?.[1];
  if (!raw) return undefined;
  try {
    const profile = JSON.parse(decodeURIComponent(raw)) as { agencyName?: unknown };
    return typeof profile.agencyName === "string" && profile.agencyName.trim()
      ? profile.agencyName.trim()
      : undefined;
  } catch {
    return undefined;
  }
}

export function readAgencyBranding(): AgencyBranding {
  const profileAgencyName = readProfileAgencyName();
  const fallback: AgencyBranding = {
    agencyName: profileAgencyName ?? splashConfig.branding.defaultAgency,
    clientLogo: null,
  };
  if (typeof window === "undefined") return fallback;
  try {
    const raw = window.localStorage.getItem(BRANDING_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<AgencyBranding>;
    return {
      agencyName: profileAgencyName ?? (
        typeof parsed.agencyName === "string" && parsed.agencyName.trim()
          ? parsed.agencyName.trim()
          : fallback.agencyName
      ),
      clientLogo: typeof parsed.clientLogo === "string" && parsed.clientLogo ? parsed.clientLogo : null,
    };
  } catch {
    return fallback;
  }
}

/* ── Intro du jour / touche Échap ───────────────────────────────────────── */

const SPLASH_DAY_KEY = "azsellpro.splash.day";
const SPLASH_COUNT_KEY = "azsellpro.splash.count";

function todayKey(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/**
 * Enregistre l'ouverture du splash et retourne son index dans la journée
 * (1 = première ouverture). À appeler une fois par montage.
 */
export function recordSplashOpen(): number {
  if (typeof window === "undefined") return 1;
  try {
    const today = todayKey();
    if (window.localStorage.getItem(SPLASH_DAY_KEY) !== today) {
      window.localStorage.setItem(SPLASH_DAY_KEY, today);
      window.localStorage.setItem(SPLASH_COUNT_KEY, "1");
      return 1;
    }
    const count = Number(window.localStorage.getItem(SPLASH_COUNT_KEY) ?? "1") + 1;
    window.localStorage.setItem(SPLASH_COUNT_KEY, String(count));
    return count;
  } catch {
    return 1;
  }
}

/** Échap n'est actif qu'à partir de la deuxième ouverture de la journée. */
export function canSkipIntro(openIndex: number): boolean {
  return openIndex >= 2;
}

/* ── Sons (WebAudio, aucun asset requis) ────────────────────────────────── */

let audioCtx: AudioContext | null = null;

function getCtx(): AudioContext | null {
  if (!splashConfig.sounds.enabled || typeof window === "undefined") return null;
  try {
    audioCtx ??= new AudioContext();
    if (audioCtx.state === "suspended") void audioCtx.resume();
    return audioCtx;
  } catch {
    return null;
  }
}

export function playBootSound(kind: "step" | "success"): void {
  const ctx = getCtx();
  if (!ctx) return;
  const vol = splashConfig.sounds.volume;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = "sine";
  const t = ctx.currentTime;
  if (kind === "step") {
    osc.frequency.setValueAtTime(880, t);
    osc.frequency.exponentialRampToValueAtTime(1320, t + 0.07);
    gain.gain.setValueAtTime(vol, t);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.09);
    osc.start(t);
    osc.stop(t + 0.1);
  } else {
    osc.frequency.setValueAtTime(660, t);
    osc.frequency.setValueAtTime(880, t + 0.09);
    osc.frequency.setValueAtTime(1320, t + 0.18);
    gain.gain.setValueAtTime(vol, t);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.45);
    osc.start(t);
    osc.stop(t + 0.5);
  }
  osc.connect(gain).connect(ctx.destination);
}
