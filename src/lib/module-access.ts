// Visibilité des écrans — miroir serveur des gardes de pages.
//
// La navigation (app-shell) ne doit proposer que ce que les pages autorisent
// réellement : chaque module listé ici correspond à la garde `ctx.can()` (ou
// `canAccessDirection`) de sa page. Sans ce mapping, un utilisateur pouvait
// voir un lien (ex. « Direction générale » pour un comptable, via le droit
// `reports`) puis être redirigé par la garde serveur.
//
// Usage : calculé une fois dans le layout (app) et passé à AppShell. Le
// masquage côté client n'est qu'un confort — la vérification faisant foi
// reste côté serveur dans chaque page/action.

import { canAccessDirection } from "@/lib/direction";
import { myRequests, pendingForUser } from "@/lib/approvals";
import type { SessionContext } from "@/lib/session";

/** Modules donnant accès au centre de validation (miroir de validation/page.tsx). */
const VALIDATE_MODULES = ["sales", "purchases", "stock", "cash", "accounting"] as const;

/**
 * Retourne l'ensemble des clés visibles : `ModuleKey` pour les modules de
 * MODULES (src/lib/nav.ts) et le `href` pour les accès rapides (EXTRA_NAV).
 */
export async function visibleModules(ctx: SessionContext, opts: { includeValidation?: boolean } = {}): Promise<Set<string>> {
  const visible = new Set<string>(["espace"]);
  const can = (m: Parameters<SessionContext["can"]>[0], a: Parameters<SessionContext["can"]>[1]) =>
    ctx.can(m, a);
  const includeValidation = opts.includeValidation !== false;

  // Vue d'ensemble
  if (can("reports", "view")) {
    visible.add("dashboard");
    visible.add("rapports");
  }

  // Centre de validation : droit « validate » sur un module, ou des demandes
  // de circuit de validation en cours (habilitation propre au circuit).
  if (includeValidation) {
    if (VALIDATE_MODULES.some((m) => can(m, "validate"))) {
      visible.add("validation");
    } else {
      const [pending, mine] = await Promise.all([pendingForUser(ctx), myRequests(ctx)]);
      if (pending.length > 0 || mine.length > 0) visible.add("validation");
    }
  }

  // Modules de gestion / finance — miroir des gardes `ctx.can(x, "view")`.
  const moduleGuards: [string, boolean][] = [
    ["ventes", can("sales", "view")],
    ["pos", can("pos", "view")],
    ["achats", can("purchases", "view")],
    ["stocks", can("stock", "view")],
    ["caisses", can("cash", "view")],
    ["banque", can("bank", "view")],
    ["tiers", can("tiers", "view") || can("sales", "view") || can("purchases", "view")],
    ["comptabilite", can("accounting", "view")],
    ["immobilisations", can("immobilisations", "view") || can("accounting", "view")],
    ["fiscalite", can("tax", "view")],
    ["administration", can("administration", "view")],
    // Espace direction : reports.view + rôle de pilotage (PROMPT C).
    ["direction", canAccessDirection(ctx)],
  ];
  for (const [key, ok] of moduleGuards) if (ok) visible.add(key);

  // Accès rapides (EXTRA_NAV) — clés = href.
  if (can("stock", "view")) visible.add("/inventaires");
  if (can("cash", "view") || can("bank", "view")) visible.add("/caisses-banque");

  return visible;
}
