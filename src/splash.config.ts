/**
 * Configuration du splash screen de démarrage AZsellpro+.
 * Tous les réglages visuels et de séquence sont centralisés ici.
 */
export const splashConfig = {
  /** Durée minimale d'affichage du splash (ms), même si tout est prêt. */
  minDurationMs: 5000,
  /** Densité des particules canvas (0.5 = sobre, 1 = standard, 1.5 = dense). */
  particleDensity: 1,
  /** Nombre max de particules "données" en cascade. */
  dataColumns: 26,
  /** Carte 2D d'Afrique Centrale (désactivée : le globe 3D WebGL la remplace). */
  showMap: false,
  /** Sons de démarrage (bips WebAudio — aucun fichier externe requis). */
  sounds: {
    enabled: false,
    /** Volume des bip (0..1). */
    volume: 0.04,
  },
  /** Identité par défaut (utilisée tant qu'aucun paramètre local n'existe). */
  branding: {
    appName: "AZsellpro+",
    edition: "Édition Bureau",
    defaultAgency: "Réseau multi-agences",
    version: "0.1.0",
    protocol: "SYSCOHADA révisé",
  },
  /** Palette — bleu nuit / cyan néon / bleu électrique / ambre finance / vert validation. */
  colors: {
    bg: "#050B18",
    cyan: "#00E5FF",
    blue: "#2979FF",
    amber: "#FFB800",
    green: "#00E676",
    red: "#FF5252",
  },
} as const;

export type SplashConfig = typeof splashConfig;
