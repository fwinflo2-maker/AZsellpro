"use client";

import { useEffect } from "react";

/**
 * Retour visuel global sur les boutons d'action : au clic d'un bouton
 * d'envoi (ou d'un bouton `.btn`), il passe en état « occupé » — spinner
 * animé par CSS (`[data-busy]`) — jusqu'à la fin du traitement.
 *
 * Fin du traitement détectée sans toucher aux écrans : le bouton redevient
 * actif après avoir été désactivé, la page change, ou au plus tard après 15 s.
 * Un bouton jamais désactivé garde le spinner un court instant (accusé de clic).
 */
export function ButtonFeedback() {
  useEffect(() => {
    const timers = new WeakMap<HTMLElement, number>();

    function release(btn: HTMLElement) {
      btn.removeAttribute("data-busy");
      const t = timers.get(btn);
      if (t) window.clearInterval(t);
      timers.delete(btn);
    }

    function arm(btn: HTMLButtonElement) {
      if (btn.hasAttribute("data-busy") || btn.disabled) return;
      if (btn.closest("[data-no-busy]")) return;
      btn.setAttribute("data-busy", "");
      const started = Date.now();
      let sawDisabled = false;
      const t = window.setInterval(() => {
        if (!btn.isConnected) return release(btn);
        if (btn.disabled) sawDisabled = true;
        const elapsed = Date.now() - started;
        if ((sawDisabled && !btn.disabled) || (!sawDisabled && elapsed > 700) || elapsed > 15_000) release(btn);
      }, 120);
      timers.set(btn, t);
    }

    function onClick(e: MouseEvent) {
      if (e.button !== 0) return;
      const btn = (e.target as HTMLElement).closest?.("button");
      if (!(btn instanceof HTMLButtonElement)) return;
      const isSubmit = btn.type === "submit" && !!btn.form;
      const isAction = btn.classList.contains("btn") || btn.classList.contains("btn-login") || btn.classList.contains("cl-tool-btn");
      if (!isSubmit && !isAction) return;
      // Les boutons qui ouvrent/ferment un panneau ne déclenchent pas de chargement.
      if (btn.getAttribute("aria-expanded") != null || btn.closest("summary")) return;
      // Laisser React traiter le clic (validation, disabled) avant d'armer.
      requestAnimationFrame(() => arm(btn));
    }

    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, []);

  return null;
}
