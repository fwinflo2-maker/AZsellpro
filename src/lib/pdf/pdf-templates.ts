// Catalogue des modèles de documents (factures, devis, avoirs, bons…).
// Fichier PUR (aucun import serveur) : utilisé par le moteur PDF, la feuille
// d'impression HTML et la galerie de l'onboarding / de l'identité visuelle.
//
// Réglage par entreprise : clé `document.pdf_template` = { id, color? }.
// `color` (hex) remplace la couleur de marque du modèle choisi.

export type PdfHeaderStyle = "band" | "classic" | "minimal";
export type PdfTableStyle = "filled" | "lined";

export interface PdfStyle {
  navy: string;
  accent: string;
  accentTo: string;
  accentSoft: string;
  accentLine: string;
  border: string;
  surface: string;
  brandFrom: string;
  brandTo: string;
  gold: string;
  /** Totaux de soldes. */
  balance: string;
  ink: string;
  muted: string;
  onBrand: string;
  header: PdfHeaderStyle;
  table: PdfTableStyle;
  /** Liseré multicolore sous l'en-tête (remplace le filet doré). */
  stripe?: string[];
}

export const DEFAULT_PDF_STYLE: PdfStyle = {
  navy: "#0B2E59",
  accent: "#C2410C",
  accentTo: "#F97316",
  accentSoft: "#FFF3E8",
  accentLine: "#FED7AA",
  border: "#D9E4F2",
  surface: "#F4F8FD",
  brandFrom: "#C2410C",
  brandTo: "#F97316",
  gold: "#FFB020",
  balance: "#DC2626",
  ink: "#1E293B",
  muted: "#64748B",
  onBrand: "#FFF7ED",
  header: "band",
  table: "filled",
};

export interface PdfTemplate {
  id: string;
  name: string;
  /** Famille de mise en page, affichée dans la galerie. */
  family: string;
  description: string;
  /** Pour qui ce modèle est pensé. */
  bestFor: string;
  style: Partial<PdfStyle>;
}

export const PDF_TEMPLATES: PdfTemplate[] = [
  {
    id: "signature",
    name: "Signature AZsellpro",
    family: "Bandeau",
    description: "Bandeau dégradé orange, filet doré, logo détouré : la charte d'origine.",
    bestFor: "Commerce, distribution",
    style: {},
  },
  {
    id: "marine",
    name: "Corporate Marine",
    family: "Bandeau",
    description: "Bleu nuit profond et or : sobre, institutionnel, rassurant.",
    bestFor: "Holdings, BTP, sociétés de services",
    style: {
      brandFrom: "#0B2E59", brandTo: "#1D4E89", accent: "#1D4E89", accentTo: "#2563EB",
      accentSoft: "#EEF4FC", accentLine: "#BFD3EE", gold: "#E0B040", onBrand: "#E6EEF9",
    },
  },
  {
    id: "emeraude",
    name: "Émeraude",
    family: "Bandeau",
    description: "Vert émeraude lumineux, idéal pour une image saine et fraîche.",
    bestFor: "Pharmacie, alimentation, agro",
    style: {
      brandFrom: "#047857", brandTo: "#10B981", accent: "#047857", accentTo: "#10B981",
      accentSoft: "#ECFDF5", accentLine: "#A7F3D0", gold: "#FCD34D", onBrand: "#ECFDF5", navy: "#064E3B",
    },
  },
  {
    id: "kente",
    name: "Kente",
    family: "Bandeau",
    description: "Vert profond et liseré tricolore jaune · vert · rouge, inspiré des tissages d'Afrique de l'Ouest.",
    bestFor: "Marques locales, artisanat, mode",
    style: {
      brandFrom: "#14532D", brandTo: "#166534", accent: "#15803D", accentTo: "#16A34A",
      accentSoft: "#F0FDF4", accentLine: "#BBF7D0", gold: "#FACC15", onBrand: "#F0FDF4", navy: "#14532D",
      stripe: ["#FACC15", "#16A34A", "#DC2626"],
    },
  },
  {
    id: "royal",
    name: "Royal Violet",
    family: "Bandeau",
    description: "Dégradé violet-indigo moderne, très « tech ».",
    bestFor: "Électronique, télécoms, startups",
    style: {
      brandFrom: "#4C1D95", brandTo: "#6366F1", accent: "#5B21B6", accentTo: "#6366F1",
      accentSoft: "#F5F3FF", accentLine: "#DDD6FE", gold: "#F0ABFC", onBrand: "#EDE9FE", navy: "#2E1065",
    },
  },
  {
    id: "ocean",
    name: "Océan Turquoise",
    family: "Bandeau",
    description: "Bleu canard vers turquoise : frais, net, contemporain.",
    bestFor: "Logistique, transit, hôtellerie",
    style: {
      brandFrom: "#0E7490", brandTo: "#14B8A6", accent: "#0E7490", accentTo: "#14B8A6",
      accentSoft: "#ECFEFF", accentLine: "#A5F3FC", gold: "#FDE68A", onBrand: "#ECFEFF", navy: "#164E63",
    },
  },
  {
    id: "cabinet",
    name: "Classique Cabinet",
    family: "Classique",
    description: "Fond blanc, en-tête aéré, filet de couleur : le style des cabinets et études.",
    bestFor: "Cabinets, conseil, professions libérales",
    style: {
      header: "classic",
      brandFrom: "#0B2E59", brandTo: "#1E40AF", accent: "#1E3A8A", accentTo: "#1E40AF",
      accentSoft: "#EFF6FF", accentLine: "#BFDBFE", gold: "#1E40AF",
    },
  },
  {
    id: "bordeaux",
    name: "Bordeaux Prestige",
    family: "Classique",
    description: "Bordeaux et filets fins : une touche haut de gamme.",
    bestFor: "Vins & spiritueux, luxe, joaillerie",
    style: {
      header: "classic",
      brandFrom: "#7F1D1D", brandTo: "#9F1239", accent: "#881337", accentTo: "#BE123C",
      accentSoft: "#FFF1F2", accentLine: "#FECDD3", gold: "#B45309", navy: "#4C0519",
    },
  },
  {
    id: "terracotta",
    name: "Terracotta Sahel",
    family: "Classique",
    description: "Ocre et terre cuite, chaleureux et enraciné.",
    bestFor: "Quincaillerie, matériaux, immobilier",
    style: {
      header: "classic",
      brandFrom: "#9A3412", brandTo: "#D97706", accent: "#9A3412", accentTo: "#D97706",
      accentSoft: "#FFF7ED", accentLine: "#FED7AA", gold: "#D97706", navy: "#431407",
    },
  },
  {
    id: "graphite",
    name: "Minimal Graphite",
    family: "Minimaliste",
    description: "Noir et blanc, tableau à filets, aucune fioriture. Économe en encre.",
    bestFor: "Impression noir & blanc, industrie",
    style: {
      header: "minimal", table: "lined",
      brandFrom: "#111827", brandTo: "#374151", accent: "#111827", accentTo: "#374151",
      accentSoft: "#F9FAFB", accentLine: "#D1D5DB", gold: "#111827", navy: "#111827",
      surface: "#FAFAFA", border: "#E5E7EB",
    },
  },
  {
    id: "azur",
    name: "Minimal Azur",
    family: "Minimaliste",
    description: "Blanc pur et touche de bleu vif, tableau à filets : clair et lisible.",
    bestFor: "Services, informatique, formation",
    style: {
      header: "minimal", table: "lined",
      brandFrom: "#2563EB", brandTo: "#38BDF8", accent: "#2563EB", accentTo: "#38BDF8",
      accentSoft: "#EFF6FF", accentLine: "#BFDBFE", gold: "#2563EB", navy: "#0F172A",
    },
  },
  {
    id: "ivoire",
    name: "Ivoire Élégant",
    family: "Minimaliste",
    description: "Tons sable et or brun, typographie posée : chic et discret.",
    bestFor: "Mode, beauté, décoration",
    style: {
      header: "minimal", table: "lined",
      brandFrom: "#78350F", brandTo: "#B45309", accent: "#92400E", accentTo: "#B45309",
      accentSoft: "#FFFBEB", accentLine: "#FDE68A", gold: "#B45309", navy: "#451A03",
      surface: "#FFFDF7", border: "#F1E7D0",
    },
  },
];

export const PDF_TEMPLATE_KEY = "document.pdf_template";

export interface PdfTemplateChoice { id: string; color?: string | null }

const HEX = /^#[0-9a-f]{6}$/i;

export function isHexColor(v: unknown): v is string {
  return typeof v === "string" && HEX.test(v);
}

/** Lit la valeur stockée (JSON ou simple identifiant). */
export function parseTemplateChoice(value: unknown): PdfTemplateChoice {
  if (typeof value === "string") return { id: value };
  if (value && typeof value === "object") {
    const o = value as Record<string, unknown>;
    return { id: typeof o.id === "string" ? o.id : "signature", color: isHexColor(o.color) ? o.color : null };
  }
  return { id: "signature" };
}

function mix(hex: string, other: string, t: number): string {
  const a = parseInt(hex.slice(1), 16);
  const b = parseInt(other.slice(1), 16);
  const ch = (s: number) => Math.round(((a >> s) & 255) * (1 - t) + ((b >> s) & 255) * t);
  return `#${[16, 8, 0].map((s) => ch(s).toString(16).padStart(2, "0")).join("")}`.toUpperCase();
}

/** Style complet d'un modèle, avec couleur de marque personnalisée éventuelle. */
export function resolvePdfStyle(choice?: PdfTemplateChoice | null): PdfStyle {
  const tpl = PDF_TEMPLATES.find((t) => t.id === choice?.id) ?? PDF_TEMPLATES[0];
  const style: PdfStyle = { ...DEFAULT_PDF_STYLE, ...tpl.style };
  const color = choice?.color;
  if (isHexColor(color)) {
    style.brandFrom = color.toUpperCase();
    style.brandTo = mix(color, "#FFFFFF", 0.28);
    style.accent = color.toUpperCase();
    style.accentTo = mix(color, "#FFFFFF", 0.28);
    style.accentSoft = mix(color, "#FFFFFF", 0.93);
    style.accentLine = mix(color, "#FFFFFF", 0.7);
    style.onBrand = mix(color, "#FFFFFF", 0.9);
    if (style.header !== "band") style.gold = color.toUpperCase();
  }
  return style;
}

/** Variables CSS de la feuille d'impression HTML (`print-document.tsx`). */
export function pdfStyleCssVars(s: PdfStyle): Record<string, string> {
  return {
    "--pd-accent": s.accent,
    "--pd-from": s.brandFrom,
    "--pd-to": s.brandTo,
    "--pd-gold": s.gold,
    "--pd-navy": s.navy,
    "--pd-soft": s.accentSoft,
    "--pd-line": s.accentLine,
    "--pd-surface": s.surface,
    "--pd-border": s.border,
    "--pd-on": s.onBrand,
    "--pd-stripe": s.stripe ? `linear-gradient(90deg, ${s.stripe.map((c, i, a) => `${c} ${(i / a.length) * 100}% ${((i + 1) / a.length) * 100}%`).join(", ")})` : `linear-gradient(90deg, ${s.gold}, ${s.gold})`,
  };
}
