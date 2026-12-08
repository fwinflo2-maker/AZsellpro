"use client";

import type { ReactNode } from "react";

/** Bouton qui ouvre l'assistant Azi et lui pose directement une question. */
export function AziAskButton({ question, className, children }: { question?: string; className?: string; children: ReactNode }) {
  return (
    <button type="button" className={className} data-no-busy
      onClick={() => window.dispatchEvent(new CustomEvent("azi:ask", { detail: { question } }))}>
      {children}
    </button>
  );
}
