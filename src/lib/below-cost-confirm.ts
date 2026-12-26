import { checkBelowCostAction } from "@/app/(app)/below-cost-actions";
import { askConfirm } from "@/lib/dialogs";
import type { BelowCostInput } from "@/lib/below-cost";

/** Confirmation en rouge quand un prix de vente passe sous le prix d'achat. */
export async function confirmBelowCost(input: BelowCostInput): Promise<boolean> {
  // Sans réponse du serveur, la saisie continue : l'alerte à la connexion reste.
  const names = await checkBelowCostAction(input).catch(() => []);
  if (!names.length) return true;
  return askConfirm(
    `ATTENTION : le prix de vente est inférieur au prix d'achat pour ${names.slice(0, 8).join(", ")}${names.length > 8 ? "…" : ""}.\n\nVoulez-vous continuer quand même ?`,
    { danger: true },
  );
}
