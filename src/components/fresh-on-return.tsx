"use client";

import { Fragment, useLayoutEffect, useState, type ReactNode } from "react";

/**
 * Next.js garde en mémoire les écrans quittés (Activity) : un formulaire de
 * saisie réapparaîtrait avec la pièce précédente. Ici, quitter l'écran le remet
 * à neuf.
 */
export function FreshOnReturn({ children }: { children: ReactNode }) {
  const [visit, setVisit] = useState(0);
  useLayoutEffect(() => () => setVisit((v) => v + 1), []);
  return <Fragment key={visit}>{children}</Fragment>;
}
