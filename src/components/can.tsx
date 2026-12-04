"use client";

import type { ReactNode } from "react";
import { useCan } from "@/lib/use-can";
import type { PermissionAction, PermModule } from "@/lib/profiles";

/** Affiche ses enfants uniquement si l'utilisateur a le droit module × action. */
export function Can({ module, action, children }: {
  module: PermModule;
  action: PermissionAction;
  children: ReactNode;
}) {
  const allowed = useCan(module, action);
  return allowed ? <>{children}</> : null;
}
