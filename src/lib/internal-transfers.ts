// Brouillard toutes caisses confondues : un transfert d'une caisse à une autre
// y figurerait deux fois (sortie puis entrée) sans changer l'argent détenu.
// Module pur.

export interface TransferLeg {
  id: string;
  direction: string;
  amount: number;
  reason: string | null;
  reference: string | null;
  register: string;
}

/**
 * Identifiants des deux côtés des transferts internes. Seules les paires
 * complètes sont rendues : un envoi vers la banque, ou une réception hors de la
 * période affichée, reste visible et le solde ne change pas.
 */
export function internalTransferIds(legs: TransferLeg[]): Set<string> {
  const hidden = new Set<string>();
  const transfer = /^(versement|recette de clôture|réception versement|annulation versement)/i;
  const waiting = new Map<string, TransferLeg[]>();
  for (const leg of legs) {
    if (!leg.reference || !transfer.test(leg.reason ?? "")) continue;
    const key = `${leg.reference}|${leg.amount}`;
    const others = waiting.get(key) ?? [];
    const i = others.findIndex((o) => o.direction !== leg.direction && o.register !== leg.register);
    if (i >= 0) {
      hidden.add(leg.id);
      hidden.add(others[i].id);
      others.splice(i, 1);
    } else others.push(leg);
    waiting.set(key, others);
  }
  return hidden;
}
