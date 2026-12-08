"use server";

import { revalidatePath } from "next/cache";
import { getSessionContext } from "@/lib/session";
import { posCheckout } from "@/lib/pos";
import type { SalesLineInput } from "@/lib/sales";

export interface PosResult {
  ok: boolean;
  error?: string;
  documentId?: string;
  reference?: string;
  total?: number;
  change?: number;
}

export async function posCheckoutAction(input: {
  lines: SalesLineInput[];
  method?: "cash" | "bank" | "mobile_money" | "check";
  /** Paiement ventilé (prioritaire sur `method` si fourni). */
  payments?: { method: "cash" | "bank" | "mobile_money" | "check"; amount: number }[];
  receivedAmount?: number;
  discount?: number;
  /** Vendeuse qui a amené le client comptoir. */
  salesRepId?: string;
  /** Nom (et téléphone) de l'acheteur au comptoir. */
  buyerName?: string;
  buyerPhone?: string;
}): Promise<PosResult> {
  const ctx = await getSessionContext();
  if (!ctx) return { ok: false, error: "Session expirée." };
  if (!ctx.can("pos", "create")) return { ok: false, error: "Permission refusée sur le point de vente." };

  const agencyId = ctx.agency?.id ?? ctx.agencyIds[0];
  if (!agencyId) return { ok: false, error: "Aucune agence dans votre périmètre." };

  try {
    if (!(input.buyerName ?? "").trim()) return { ok: false, error: "Indiquez le nom de l'acheteur." };
    const { requiresRepForCounter, assignDocumentRep } = await import("@/lib/sales-reps");
    if (!input.salesRepId && (await requiresRepForCounter(ctx.companyId!, agencyId))) {
      return { ok: false, error: "Choisissez la vendeuse qui a amené ce client." };
    }
    const res = await posCheckout(
      { companyId: ctx.companyId!, agencyId, userId: ctx.dbUser?.id ?? null, remiseLimitPct: ctx.specialLimit("REMISE_MAX") },
      { lines: input.lines, method: input.method, payments: input.payments, receivedAmount: input.receivedAmount, discount: input.discount },
    );
    if (input.salesRepId && res.documentId) await assignDocumentRep(ctx.companyId!, res.documentId, input.salesRepId);
    if (res.documentId) {
      const { attachCounterBuyer } = await import("@/lib/counter-buyers");
      await attachCounterBuyer(ctx.companyId!, res.documentId, { name: input.buyerName, phone: input.buyerPhone, agencyId });
    }
    revalidatePath("/pos");
    revalidatePath("/ventes");
    revalidatePath("/caisses");
    return { ok: true, documentId: res.documentId, reference: res.reference, total: res.total, change: res.change };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur lors de l'encaissement." };
  }
}
