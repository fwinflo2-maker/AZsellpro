// Après la validation d'un retour : l'application demande la somme à rembourser
// au client en compte (le comptoir est remboursé d'office par le serveur).

import { refundableAction, refundReturnAction } from "@/app/(app)/caisses/actions";
import { askText } from "@/lib/dialogs";
import { amount } from "@/lib/format";

export async function askRefund(creditNoteId: string): Promise<{ notice?: string; error?: string }> {
  const due = await refundableAction(creditNoteId);
  if (!due.ok) return { error: due.error };
  if (due.counter) return {};
  if (!due.amount) return { notice: "Rien à rembourser en espèces : le montant est déduit de la dette du client." };
  const answer = await askText(
    `Somme à rembourser à ${due.buyer} (au plus ${amount(due.amount)} FCFA) ? Ce qui n'est pas rendu maintenant reste inscrit « à rembourser ».`,
    String(due.amount),
  );
  const value = answer === null ? 0 : Number(answer.replace(/\s/g, "").replace(",", "."));
  const kept = `Reste à rembourser : ${amount(due.amount)} FCFA.`;
  if (value === 0) return { notice: kept };
  if (!(value > 0)) return { error: `Somme invalide. ${kept}` };
  const res = await refundReturnAction({ creditNoteId, amount: value });
  if (!res.ok) return { error: `Argent non rendu : ${res.error} ${kept}` };
  const rest = Math.max(0, due.amount - value);
  return { notice: `${amount(value)} FCFA sortis de la caisse.${rest > 0.005 ? ` Reste à rembourser : ${amount(rest)} FCFA.` : ""}` };
}
