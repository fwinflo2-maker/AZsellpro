"use server";

import { revalidatePath } from "next/cache";
import { canEditValidated } from "@/lib/admin-invoice-edit";
import { removeDuplicateInvoices } from "@/lib/duplicate-invoices";
import { getSessionContext } from "@/lib/session";

export async function removeDuplicatesAction(ids: string[], removePayments: boolean): Promise<{ ok: boolean; message: string }> {
  const ctx = await getSessionContext();
  if (!ctx?.companyId) return { ok: false, message: "Session expirée." };
  if (!canEditValidated(ctx)) return { ok: false, message: "Réservé à l'administrateur." };
  try {
    const { done, errors } = await removeDuplicateInvoices(ctx, ids, removePayments);
    revalidatePath("/", "layout");
    const message = [done.length ? `${done.length} double(s) supprimé(s) : ${done.join(", ")}.` : "Aucun double supprimé.", ...errors].join(" ");
    return { ok: errors.length === 0, message };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Suppression impossible." };
  }
}
