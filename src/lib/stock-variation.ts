// Valorisation des mouvements de stock pour la comptabilité (module pur).

export interface ValuedMovement {
  agencyId: string;
  createdAt: Date;
  direction: string; // IN | OUT
  quantity: number;
  unitCost: number;
  reason: string | null;
  reference: string | null;
}

/** « ouverture » : stock de départ, il n'est pas une variation de la période. */
export type StockKind = "variation" | "ouverture";

/** Jour comptable au fuseau du Congo (UTC+1). */
export const stockDay = (d: Date) => new Date(d.getTime() + 3_600_000).toISOString().slice(0, 10);

export function stockKind(reason: string | null, reference: string | null): StockKind {
  return reason === "initial" || reference?.startsWith("OUVERTURE-") ? "ouverture" : "variation";
}

/**
 * Valeur nette entrée en stock (négative = sortie) par agence, jour et nature.
 * Clé : `agence|AAAA-MM-JJ|nature`. Les transferts entre agences sont ignorés :
 * le coût est constaté dans l'agence qui vend.
 */
export function stockTargets(movements: ValuedMovement[]): Map<string, number> {
  const totals = new Map<string, number>();
  for (const m of movements) {
    if (m.reason === "transfer") continue;
    const key = `${m.agencyId}|${stockDay(m.createdAt)}|${stockKind(m.reason, m.reference)}`;
    const value = (m.direction === "IN" ? 1 : -1) * m.quantity * m.unitCost;
    totals.set(key, (totals.get(key) ?? 0) + value);
  }
  for (const [k, v] of totals) totals.set(k, Math.round(v * 100) / 100);
  return totals;
}
