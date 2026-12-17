// TVA au Congo-Brazzaville — loi de finances 2026 (JO, édition spéciale n° 3-2026) :
// TVA 18 %, taux réduit 5 % (annexe 5), exonérations de première nécessité
// (annexe 3) et centimes additionnels fixés à 5 % du montant de la TVA.
// Module sans accès base : utilisable côté client comme côté serveur.

export const CENTIMES_DEFAULT_RATE = 5;

const round = (n: number) => Math.round(n * 100) / 100;

/** Centimes additionnels calculés sur un montant de TVA. */
export function centimesOn(taxTotal: number, rate: number): number {
  return rate > 0 ? round((taxTotal * rate) / 100) : 0;
}

/**
 * Centimes d'une pièce enregistrée : ce qui sépare le TTC du HT net + TVA.
 * La TVA et le total des lignes restent hors centimes.
 */
export function documentCentimes(d: { total: unknown; subtotal: unknown; taxTotal: unknown }): number {
  const rest = round(Number(d.total) - Number(d.subtotal) - Number(d.taxTotal));
  return rest > 0.005 ? rest : 0;
}

interface VatRule {
  rate: 0 | 5;
  /** Désignation de l'annexe. */
  label: string;
  match: RegExp;
  except?: RegExp;
}

// Les motifs portent sur la désignation en minuscules et sans accents.
const RULES: VatRule[] = [
  { rate: 0, label: "Préparations pour l'alimentation des enfants", match: /\b(lait infantile|cerelac|farine infantile|aliment (pour )?(bebe|enfant)s?)\b/ },
  { rate: 0, label: "Aliments de bétail", match: /\b(aliments? (de |pour )?(betail|volaille|poussins?|porcs?|poulets?))\b/, except: /\b(chiens?|chats?)\b/ },
  { rate: 0, label: "Viandes et volailles", match: /\b(viandes?|boeuf|porc|mouton|poulets?|volailles?|dinde|cuisses? de poulet|ailes? de poulet)\b/, except: /\b(cube|bouillon|arome)\b/ },
  { rate: 0, label: "Poisson de mer (hors luxe) et poisson salé", match: /\b(poissons?|chinchards?|maquereaux?|morue)\b/, except: /\b(saumon|thon|conserve|boite)\b/ },
  { rate: 0, label: "Blé et maïs (hors semences)", match: /^(ble|mais)\b/, except: /\bsemences?\b/ },
  { rate: 0, label: "Huile végétale", match: /\bhuile (vegetale|de palme|alimentaire)\b/ },
  { rate: 0, label: "Levure", match: /\blevure\b/ },
  { rate: 0, label: "Produits pharmaceutiques", match: /\b(medicaments?|antibiotiques?|quinine|insuline|paracetamol|amoxicilline)\b/ },
  { rate: 0, label: "Engrais, insecticides et pesticides", match: /\b(engrais|insecticides?|pesticides?)\b/ },
  { rate: 0, label: "Cahiers et livres", match: /\b(cahiers?|livres? scolaires?|manuels? scolaires?)\b/ },
  { rate: 0, label: "Matériel médical et pour invalides", match: /\b(fauteuils? roulants?|lunettes? correctrices?|gants? (de )?chirurg\w*|sterilisateurs?)\b/ },
  { rate: 5, label: "Lait et crème de lait", match: /^(lait|creme de lait)\b/, except: /\b(toilette|corps|demaquillant|beaute|infantile)\b/ },
  { rate: 5, label: "Tomate", match: /^tomates?\b/, except: /\b(concentree?s?|sauce|ketchup|puree)\b/ },
  { rate: 5, label: "Riz", match: /^riz\b/ },
  { rate: 5, label: "Farine de froment", match: /\bfarine (de )?(froment|ble)\b/ },
  { rate: 5, label: "Sucre", match: /^sucre\b/ },
  { rate: 5, label: "Boulangerie, pâtisserie, biscuiterie", match: /^(pains?|biscuits?|gateaux?|croissants?)\b/ },
  { rate: 5, label: "Sel", match: /^sel\b/ },
];

/** Taux légal probable d'un article d'après sa désignation (null = aucun motif reconnu). */
export function suggestVat(name: string): { rate: 0 | 5; label: string } | null {
  const text = name.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
  const rule = RULES.find((r) => r.match.test(text) && !r.except?.test(text));
  return rule ? { rate: rule.rate, label: rule.label } : null;
}
