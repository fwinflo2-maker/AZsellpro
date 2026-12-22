"use server";

import { revalidatePath } from "next/cache";
import { getSessionContext } from "@/lib/session";
import { posCheckout } from "@/lib/pos";
import type { SalesLineInput } from "@/lib/sales";
import { isCashier } from "@/lib/classic-home";

export interface PosResult {
  ok: boolean;
  error?: string;
  documentId?: string;
  reference?: string;
  total?: number;
  change?: number;
  /** Part du total réglée par une avance du client. */
  advance?: number;
}

/** Avance non servie de l'acheteur saisi au point de vente. */
export async function posAdvanceAction(input: { buyerName: string; buyerPhone?: string }): Promise<{ ok: boolean; advance: number }> {
  const ctx = await getSessionContext();
  if (!ctx || !ctx.can("pos", "create")) return { ok: false, advance: 0 };
  try {
    const { findCounterBuyer } = await import("@/lib/counter-buyers");
    const buyer = await findCounterBuyer(ctx.companyId!, { name: input.buyerName, phone: input.buyerPhone });
    if (!buyer) return { ok: true, advance: 0 };
    const { ensureCounterCustomer } = await import("@/lib/sales");
    const { availableAdvances } = await import("@/lib/advances");
    const { prisma } = await import("@/lib/prisma");
    const counter = await ensureCounterCustomer(ctx.companyId!);
    const list = await availableAdvances(prisma, ctx.companyId!, counter.id, buyer.id);
    return { ok: true, advance: Math.round(list.reduce((s, a) => s + a.remaining, 0) * 100) / 100 };
  } catch {
    return { ok: false, advance: 0 };
  }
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
  /** Avance annoncée à l'écran. */
  expectedAdvance?: number;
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
      { companyId: ctx.companyId!, agencyId, userId: ctx.dbUser?.id ?? null, remiseLimitPct: ctx.specialLimit("REMISE_MAX"), direct: isCashier(ctx), selfApproves: (total) => ctx.can("sales", "validate") && ctx.withinApprovalLimit(total) },
      { lines: input.lines, method: input.method, payments: input.payments, receivedAmount: input.receivedAmount, discount: input.discount, buyer: { name: input.buyerName, phone: input.buyerPhone }, expectedAdvance: input.expectedAdvance },
    );
    if (input.salesRepId && res.documentId) await assignDocumentRep(ctx.companyId!, res.documentId, input.salesRepId);
    revalidatePath("/pos");
    revalidatePath("/ventes");
    revalidatePath("/caisses");
    return { ok: true, documentId: res.documentId, reference: res.reference, total: res.total, change: res.change, advance: res.advance };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur lors de l'encaissement." };
  }
}
