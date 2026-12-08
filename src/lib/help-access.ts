// Filtrage de l'aide (Documentation + assistant Azi) selon le profil connecté :
// une fiche n'est visible que si l'utilisateur a accès à au moins une des
// fenêtres concernées (menus et raccourcis déjà filtrés par classic-home).

import type { SessionContext } from "@/lib/session";
import { classicMenus, classicSidebar } from "@/lib/classic-home";
import { HELP_FAQ, HELP_SECTIONS, type HelpFaq, type HelpLink, type HelpSection } from "@/lib/help-content";

/** Fenêtres ouvertes à tous les utilisateurs connectés. */
const ALWAYS = ["/espace", "/messagerie", "/documentation", "/mon-compte", "/notifications", "/securite"];

export function allowedPaths(ctx: SessionContext): string[] {
  const paths = new Set(ALWAYS);
  for (const m of classicMenus(ctx)) for (const it of m.items) if (it !== "sep") paths.add(it.href.split(/[?#]/)[0]);
  for (const s of classicSidebar(ctx)) paths.add(s.href.split(/[?#]/)[0]);
  if ((["sales", "purchases", "stock", "cash", "accounting"] as const).some((m) => ctx.can(m, "validate"))) paths.add("/validation");
  return [...paths];
}

export function isAllowed(href: string, allowed: string[]): boolean {
  const base = href.split(/[?#]/)[0];
  return allowed.some((p) => base === p || base.startsWith(`${p}/`));
}

/** Une fiche est visible si l'une de ses fenêtres (requires, sinon liens) est autorisée ; sans fenêtre : visible par tous. */
function visible(entry: { requires?: string[]; links?: HelpLink[] }, allowed: string[]): boolean {
  const targets = entry.requires ?? entry.links?.map((l) => l.href) ?? [];
  // Une cible peut être un préfixe de module (« /comptabilite ») : une sous-fenêtre autorisée suffit.
  return targets.length === 0 || targets.some((h) => isAllowed(h, allowed) || allowed.some((p) => p.startsWith(`${h.split(/[?#]/)[0]}/`)));
}

export function helpForProfile(ctx: SessionContext): {
  allowed: string[];
  sections: HelpSection[];
  faq: HelpFaq[];
  isVisibleFaq: (f: HelpFaq) => boolean;
  okLinks: (links?: HelpLink[]) => HelpLink[];
} {
  const allowed = allowedPaths(ctx);
  const isVisibleFaq = (f: HelpFaq) => visible(f, allowed);
  return {
    allowed,
    sections: HELP_SECTIONS.filter((s) => visible(s, allowed)),
    faq: HELP_FAQ.filter(isVisibleFaq),
    isVisibleFaq,
    okLinks: (links = []) => links.filter((l) => isAllowed(l.href, allowed)),
  };
}
