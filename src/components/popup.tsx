"use client";

import { useEffect, type MouseEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";

/** Fenêtre pop-up de modification (fermeture : croix, Échap ou clic à côté). */
export function Popup({ label, onClose, children, wide }: { label: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onClose]);
  if (typeof document === "undefined") return null;
  // Les événements d'un portail remontent dans l'arbre React : on les arrête ici
  // pour ne pas déclencher le clic ou l'envoi d'un parent.
  return createPortal(
    <div className="modal-backdrop" onClick={(e) => e.stopPropagation()} onSubmit={(e) => e.stopPropagation()}
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="popup-card" style={wide ? { maxWidth: 880 } : undefined} role="dialog" aria-modal="true" aria-label={label}>
        <button type="button" className="icon-btn popup-close" onClick={onClose} aria-label="Fermer"><X size={16} /></button>
        {children}
      </div>
    </div>,
    document.body,
  );
}

/** Ligne de tableau cliquable : ouvre la modification, sauf clic sur un bouton ou un lien. */
export function rowEdit(open: (() => void) | false | undefined) {
  if (!open) return {};
  return {
    className: "is-clickable",
    title: "Cliquer pour modifier",
    onClick: (e: MouseEvent) => {
      if ((e.target as Element).closest("button, a, input, select, textarea, label")) return;
      open();
    },
  };
}
