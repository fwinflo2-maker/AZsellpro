import { connection } from "next/server";
import { redirect } from "next/navigation";
import Link from "next/link";
import { getSessionContext } from "@/lib/session";
import { getWorkspaceHome } from "@/lib/workspaces";
import { MODULES } from "@/lib/nav";
import { visibleModules } from "@/lib/module-access";

export const instant = false;

export default async function EspacePage() {
  await connection();
  const ctx = await getSessionContext();
  if (!ctx) redirect("/connexion");

  const home = getWorkspaceHome(ctx);

  // L'administrateur n'a pas d'espace métier : son accueil est la console d'administration.
  if (home.role === "admin") redirect("/administration");

  // Raccourcis de l'écran d'accueil filtrés avec les mêmes gardes serveur que la navigation.
  const allowedModules = await visibleModules(ctx, { includeValidation: false });
  const launchGroups = [
    { key: "gestion", label: "Gestion" },
    { key: "finance", label: "Finance" },
    { key: "pilotage", label: "Pilotage" },
    { key: "admin", label: "Administration" },
  ] as const;

  return (
    <div className="page-stack launcher-page">
      <header className="page-head launcher-heading">
        <div>
          <span className="eyebrow">{ctx.profile.roleLabel}{ctx.agency ? ` · ${ctx.agency.code}` : ""}</span>
          <h1>{home.title}</h1>
          <p>Choisissez une fonction pour commencer.</p>
        </div>
      </header>

      {launchGroups.map((group) => {
        const modules = MODULES.filter((module) =>
          module.group === group.key && allowedModules.has(module.key),
        );
        if (!modules.length) return null;
        return (
          <section key={group.key} className="launcher-group" aria-label={group.label}>
            <h2>{group.label}</h2>
            <div className="launcher-grid">
              {modules.map(({ key, href, label, icon: Icon }) => (
                <Link key={key} href={href} className="launcher-item" data-module={key}>
                  <span className="launcher-icon"><Icon size={27} strokeWidth={1.7} /></span>
                  <span>{label}</span>
                </Link>
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}
