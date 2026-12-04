"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import fr from "@/i18n/fr.json";
import { splashConfig } from "@/splash.config";
import {
  onBootStep,
  playBootSound,
  type BootStepEvent,
  type BootStepStatus,
} from "@/lib/platform";

export type BootPhase = "booting" | "ready" | "error" | "exiting" | "done";

export interface BootStep {
  id: string;
  label: string;
  status: BootStepStatus | "pending";
  detail?: string;
}

interface StepDef {
  id: string;
  weight: number;
  critical: boolean;
}

/** Séquence officielle du démarrage (ordre = affichage console). */
const STEP_DEFS: StepDef[] = [
  { id: "kernel", weight: 1, critical: true },
  { id: "sqlite", weight: 1.2, critical: true },
  { id: "migrations", weight: 1.2, critical: true },
  { id: "session", weight: 1, critical: true },
  { id: "api", weight: 1, critical: false },
  { id: "sync", weight: 1.2, critical: false },
  { id: "plan", weight: 1.1, critical: true },
  { id: "ready", weight: 0.5, critical: false },
];

const T = fr.boot;
const TOTAL_WEIGHT = STEP_DEFS.reduce((s, d) => s + d.weight, 0);

function labelFor(id: string): string {
  return (T.steps as Record<string, string>)[id] ?? id;
}

/** Résout un code de détail `cle:param1:param2` en texte français. */
function resolveDetail(detail: string | undefined): string | undefined {
  if (!detail) return undefined;
  const [key, ...args] = detail.split(":");
  const tpl = (T.details as Record<string, string>)[key];
  if (!tpl) return detail;
  return tpl.replace(/\{(\w+)\}/g, (_, name: string) => {
    const idx = ["ms", "tables", "count", "roles", "perms", "pending", "accounts"].indexOf(name);
    return idx >= 0 ? (args[idx] ?? "—") : name;
  });
}

export interface BootState {
  steps: BootStep[];
  /** Progression 0..100. */
  progress: number;
  phase: BootPhase;
  /** Vrai si la synchronisation distante est impossible (MODE HORS LIGNE). */
  offline: boolean;
  /** Étape en erreur fatale, le cas échéant. */
  failedStep?: BootStep;
  /** Étape en cours (status running). */
  currentStepId?: string;
}

function initialSteps(): BootStep[] {
  return STEP_DEFS.map((d) => ({ id: d.id, label: labelFor(d.id), status: "pending" }));
}

export function useBootSequence(onComplete?: () => void) {
  const [state, setState] = useState<BootState>(() => ({
    steps: initialSteps(),
    progress: 0,
    phase: "booting",
    offline: false,
  }));

  const startRef = useRef<number>(0);
  const finishTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const unsubscribe = useRef<(() => void) | null>(null);
  const onCompleteRef = useRef(onComplete);
  useEffect(() => {
    onCompleteRef.current = onComplete;
  });

  const applyEvent = useCallback((event: BootStepEvent) => {
    setState((prev) => {
      if (prev.phase !== "booting" && prev.phase !== "ready") return prev;
      const steps = prev.steps.map((s) =>
        s.id === event.id
          ? { ...s, status: event.status, detail: resolveDetail(event.detail) }
          : s,
      );
      const failed = steps.find((s) => s.status === "error");
      const offline = steps.some(
        (s) => (s.id === "api" || s.id === "sync") && s.status === "warning",
      );
      return { ...prev, steps, offline, failedStep: failed };
    });
  }, []);

  const computeProgress = useCallback((steps: BootStep[], elapsed: number): number => {
    let acc = 0;
    for (const def of STEP_DEFS) {
      const s = steps.find((x) => x.id === def.id);
      if (!s) continue;
      if (s.status === "ok" || s.status === "warning" || s.status === "error") acc += def.weight;
      else if (s.status === "running") acc += def.weight * 0.45;
    }
    const bySteps = (acc / TOTAL_WEIGHT) * 100;
    const byTime = Math.min(98, (elapsed / splashConfig.minDurationMs) * 100);
    return Math.min(100, Math.max(bySteps, byTime));
  }, []);

  const finish = useCallback(
    (steps: BootStep[]) => {
      const failed = steps.find(
        (s) => s.status === "error" && STEP_DEFS.find((d) => d.id === s.id)?.critical,
      );
      if (failed) {
        setState((p) => ({ ...p, steps, progress: 100, phase: "error", failedStep: failed }));
        return;
      }
      const offline = steps.some(
        (s) => (s.id === "api" || s.id === "sync") && s.status === "warning",
      );
      setState((p) => ({ ...p, steps, progress: 100, phase: "ready", offline }));
      playBootSound("success");
      // Petite pause "prêt" puis fondu de sortie.
      finishTimer.current = setTimeout(() => {
        setState((p) => ({ ...p, phase: "exiting" }));
        finishTimer.current = setTimeout(() => {
          setState((p) => ({ ...p, phase: "done" }));
          onCompleteRef.current?.();
        }, 950);
      }, 650);
    },
    [],
  );

  const subscribe = useCallback(() => {
    unsubscribe.current?.();
    startRef.current = Date.now();
    unsubscribe.current = onBootStep(applyEvent);
  }, [applyEvent]);

  const reset = useCallback(() => {
    setState({
      steps: initialSteps(),
      progress: 0,
      phase: "booting",
      offline: false,
    });
  }, []);

  // Démarrage automatique + progression continue (min duration + easing).
  useEffect(() => {
    subscribe();
    const tick = setInterval(() => {
      setState((prev) => {
        if (prev.phase !== "booting") return prev;
        const elapsed = Date.now() - startRef.current;
        return { ...prev, progress: computeProgress(prev.steps, elapsed) };
      });
    }, 90);
    return () => {
      clearInterval(tick);
      unsubscribe.current?.();
      if (finishTimer.current) clearTimeout(finishTimer.current);
    };
  }, [subscribe, computeProgress]);

  // Détection de fin : toutes les étapes ont un statut terminal.
  useEffect(() => {
    if (state.phase !== "booting") return;
    const terminal = state.steps.every(
      (s) => s.status === "ok" || s.status === "warning" || s.status === "error",
    );
    if (!terminal) return;
    const elapsed = Date.now() - startRef.current;
    const wait = Math.max(0, splashConfig.minDurationMs - elapsed);
    const t = setTimeout(() => finish(state.steps), wait + 120);
    return () => clearTimeout(t);
  }, [state.steps, state.phase, finish]);

  /** Échap : termine immédiatement la séquence (étapes restantes validées). */
  const skip = useCallback(() => {
    if (state.phase !== "booting") return;
    const completed = state.steps.map((s) =>
      s.status === "pending" || s.status === "running"
        ? { ...s, status: "ok" as const, detail: resolveDetail("skip") }
        : s,
    );
    finish(completed);
  }, [state.phase, state.steps, finish]);

  const retry = useCallback(() => {
    if (finishTimer.current) clearTimeout(finishTimer.current);
    reset();
    subscribe();
  }, [reset, subscribe]);

  return { ...state, skip, retry, T };
}
