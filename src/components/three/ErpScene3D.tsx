"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import type { ErpSceneHandle, ErpSceneTheme } from "./erp-scene";

/**
 * Conteneur React de la scène 3D « cœur ERP ».
 * Three.js est chargé à la demande (import dynamique) ; si WebGL est
 * indisponible ou échoue, `onUnavailable` est appelé et rien n'est rendu
 * (le parent garde son visuel 2D de repli).
 */
export default function ErpScene3D({
  theme,
  progress,
  reducedMotion = false,
  scale,
  offsetX,
  cards,
  className,
  style,
  onUnavailable,
}: {
  theme: ErpSceneTheme;
  /** 0..100 — révèle progressivement agences et arcs (splash). */
  progress?: number;
  reducedMotion?: boolean;
  scale?: number;
  offsetX?: number;
  cards?: number;
  className?: string;
  style?: CSSProperties;
  onUnavailable?: () => void;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const handleRef = useRef<ErpSceneHandle | null>(null);
  const progressRef = useRef(progress);
  const unavailableRef = useRef(onUnavailable);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    unavailableRef.current = onUnavailable;
  }, [onUnavailable]);

  useEffect(() => {
    progressRef.current = progress;
    if (progress != null) handleRef.current?.setProgress(progress / 100);
  }, [progress]);

  useEffect(() => {
    let cancelled = false;
    const host = hostRef.current;
    if (!host) return;
    import("./erp-scene")
      .then((mod) => {
        if (cancelled) return;
        if (!mod.webglAvailable()) throw new Error("WebGL indisponible");
        const handle = mod.createErpScene(host, { theme, reducedMotion, scale, offsetX, cards });
        if (progressRef.current != null) handle.setProgress(progressRef.current / 100);
        handleRef.current = handle;
        requestAnimationFrame(() => !cancelled && setReady(true));
      })
      .catch((err) => {
        if (cancelled) return;
        console.warn("[AZsellpro+] Scène 3D désactivée :", err);
        unavailableRef.current?.();
      });
    return () => {
      cancelled = true;
      handleRef.current?.dispose();
      handleRef.current = null;
    };
  }, [theme, reducedMotion, scale, offsetX, cards]);

  return (
    <div
      ref={hostRef}
      className={className}
      aria-hidden="true"
      style={{ opacity: ready ? 1 : 0, transition: "opacity 900ms ease", pointerEvents: "none", ...style }}
    />
  );
}
