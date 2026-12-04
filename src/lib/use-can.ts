"use client";

import { useEffect, useState } from "react";
import type { PermissionAction, PermModule } from "@/lib/profiles";

interface ProfilePermissions {
  permissions?: Record<string, { view?: boolean; actions?: string[] } | undefined>;
}

function readProfilePermissions(): ProfilePermissions["permissions"] {
  if (typeof document === "undefined") return undefined;
  const raw = document.cookie.match(/(?:^|;\s*)azp_profile=([^;]+)/)?.[1];
  if (!raw) return undefined;
  try {
    const profile = JSON.parse(decodeURIComponent(raw)) as ProfilePermissions;
    return profile.permissions;
  } catch {
    return undefined;
  }
}

/**
 * Droits du module/action courant côté client, lus depuis le cookie de profil
 * de session (rafraîchi à chaque navigation serveur). La vérification faisant
 * foi reste côté serveur (getSessionContext().can) — ceci ne sert qu'à masquer
 * les éléments d'interface.
 */
export function useCan(module: PermModule, action: PermissionAction): boolean {
  const [allowed, setAllowed] = useState(false);

  useEffect(() => {
    // Lecture du cookie = système externe : différée pour éviter un rendu
    // en cascade synchrone dans le corps de l'effet.
    queueMicrotask(() => {
      const perms = readProfilePermissions();
      const entry = perms?.[module];
      if (!entry) { setAllowed(false); return; }
      const actions = entry.actions ?? [];
      setAllowed(actions.includes(action) || (action === "view" && entry.view === true));
    });
  }, [module, action]);

  return allowed;
}
