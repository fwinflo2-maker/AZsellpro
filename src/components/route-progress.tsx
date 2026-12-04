"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";

/**
 * Barre de progression fine en haut de page pendant les navigations
 * client-side (clics sur les liens internes vers une autre page).
 * Trickle asymptotique puis complétion rapide à l'arrivée — pattern
 * type Linear/Vercel. Les changements de query (filtres) ne la déclenchent pas.
 */
export function RouteProgress() {
  const pathname = usePathname();
  const [progress, setProgress] = useState(0);
  const [visible, setVisible] = useState(false);
  const trickle = useRef<ReturnType<typeof setInterval> | null>(null);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const resetTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const stopTrickle = useCallback(() => {
    if (trickle.current) clearInterval(trickle.current);
    trickle.current = null;
  }, []);

  const finish = useCallback(() => {
    stopTrickle();
    setProgress(100);
    hideTimer.current = setTimeout(() => {
      setVisible(false);
      // Reset après le fondu pour repartir de zéro à la prochaine nav.
      resetTimer.current = setTimeout(() => setProgress(0), 350);
    }, 220);
  }, [stopTrickle]);

  // Départ : clic sur un lien interne (capture, avant Next Link).
  useEffect(() => {
    function onClick(e: MouseEvent) {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const anchor = (e.target as HTMLElement).closest?.("a[href]");
      if (!(anchor instanceof HTMLAnchorElement)) return;
      if (anchor.target === "_blank" || anchor.hasAttribute("download")) return;
      const href = anchor.getAttribute("href") ?? "";
      if (!href.startsWith("/") || href.startsWith("//")) return;
      const url = new URL(href, window.location.origin);
      if (url.origin !== window.location.origin) return;
      if (url.pathname === window.location.pathname) return;

      setVisible(true);
      setProgress(8);
      // Trickle : progression asymptotique vers ~92 % tant que la page charge.
      const started = Date.now();
      trickle.current = setInterval(() => {
        setProgress((p) => {
          const cap = Math.min(92, 8 + (Date.now() - started) / 900);
          return Math.min(cap, p + (cap - p) * 0.12 + 0.4);
        });
      }, 120);
    }
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, []);

  // Arrivée : le pathname change → la page cible est rendue.
  useEffect(() => {
    if (!visible) return;
    const id = requestAnimationFrame(() => finish());
    return () => cancelAnimationFrame(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname]);

  useEffect(() => () => {
    stopTrickle();
    if (hideTimer.current) clearTimeout(hideTimer.current);
    if (resetTimer.current) clearTimeout(resetTimer.current);
  }, [stopTrickle]);

  if (!visible && progress === 0) return null;

  return (
    <div className="route-progress" aria-hidden="true">
      <div
        className="route-progress-bar"
        style={{ width: `${progress}%`, opacity: 1 }}
      />
    </div>
  );
}
