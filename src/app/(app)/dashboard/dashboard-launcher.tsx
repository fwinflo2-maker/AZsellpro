import Link from "next/link";

import { type LauncherTile } from "@/lib/dashboard-launcher";

/**
 * Grille de lancement — accueil ERP (4 colonnes d'icônes colorées),
 * generalisée : chaque tuile ouvre un processus métier réel.
 */
const TONES = ["blue", "teal", "amber", "violet", "green", "rose"] as const;

export function DashboardLauncher({ tiles }: { tiles: LauncherTile[] }) {
  if (!tiles.length) {
    return (
      <p className="launcher-empty">
        Aucun écran disponible pour votre profil. Contactez l&apos;administrateur pour ajuster vos droits.
      </p>
    );
  }

  return (
    <div className="launcher-grid">
      {tiles.map((t, i) => {
        const Icon = t.icon;
        const tone = TONES[i % TONES.length];
        return (
          <Link key={t.key} href={t.href} className="launcher-tile" title={t.hint}>
            <span className={`launcher-icon tone-${tone}`}>
              <Icon size={26} strokeWidth={1.7} />
            </span>
            <span className="launcher-label">{t.label}</span>
          </Link>
        );
      })}
    </div>
  );
}
