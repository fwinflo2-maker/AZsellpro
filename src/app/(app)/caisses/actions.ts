"use server";

import { revalidatePath } from "next/cache";
import { getSessionContext, scopeAgencyIds } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { openCashSession, addCashMovement, closeCashSession } from "@/lib/cash";
import { maybeCreateApprovalRequest } from "@/lib/approvals";
import { listPendingRefunds, refundCounterReturn } from "@/lib/counter-refunds";

export interface ActionResult {
  ok: boolean;
  error?: string;
  /** true = soumis à un circuit de validation (PROMPT B). */
  pending?: boolean;
  /** Identifiant de la pièce créée (mouvement) : ouvre le bon en PDF. */
  reference?: string;
}

function ctxScope(ctx: NonNullable<Awaited<ReturnType<typeof getSessionContext>>>) {
  const agencyIds = scopeAgencyIds(ctx);
  if (!agencyIds.length) return { error: "Aucune agence dans votre périmètre." as const };
  const agencyId = ctx.agency?.id ?? agencyIds[0];
  return { companyId: ctx.companyId!, agencyId, agencyIds, userId: ctx.dbUser?.id ?? null };
}

export async function openSessionAction(input: { registerId: string; openingAmount: number }): Promise<ActionResult> {
  const ctx = await getSessionContext();
  if (!ctx) return { ok: false, error: "Session expirée." };
  if (!ctx.can("cash", "create")) return { ok: false, error: "Permission « créer » refusée sur les caisses." };
  const s = ctxScope(ctx);
  if ("error" in s) return { ok: false, error: s.error };
  try {
    // Profils multi-agences : la session s'ouvre dans l'agence de la caisse choisie.
    const register = await prisma.cashRegister.findFirst({
      where: { id: input.registerId, agencyId: { in: s.agencyIds }, agency: { companyId: s.companyId } },
      select: { agencyId: true },
    });
    if (!register) return { ok: false, error: "Caisse hors de votre périmètre." };
    await openCashSession({ ...s, agencyId: register.agencyId }, input);
    revalidatePath("/caisses", "layout");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}

export async function addMovementAction(input: {
  sessionId: string;
  direction: "IN" | "OUT";
  amount: number;
  reason?: string;
  accountCode?: string;
  beneficiaryName?: string;
  beneficiaryPhone?: string;
}): Promise<ActionResult> {
  const ctx = await getSessionContext();
  if (!ctx) return { ok: false, error: "Session expirée." };
  if (!ctx.can("cash", "create")) return { ok: false, error: "Permission « créer » refusée sur les caisses." };
  const s = ctxScope(ctx);
  if ("error" in s) return { ok: false, error: s.error };
  try {
    // Profils multi-agences : le mouvement suit l'agence de la caisse choisie.
    const session = await prisma.cashSession.findFirst({
      where: { id: input.sessionId, register: { agencyId: { in: s.agencyIds }, agency: { companyId: s.companyId } } },
      select: { register: { select: { agencyId: true } } },
    });
    if (!session) return { ok: false, error: "Caisse hors de votre périmètre." };
    const movement = await addCashMovement({ ...s, agencyId: session.register.agencyId }, input);
    revalidatePath("/caisses", "layout");
    return { ok: true, reference: movement.id };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}

/** Somme que l'on peut encore rendre sur un retour (0 : rien). */
export async function refundableAction(creditNoteId: string): Promise<ActionResult & { amount?: number; buyer?: string; counter?: boolean }> {
  const ctx = await getSessionContext();
  if (!ctx) return { ok: false, error: "Session expirée." };
  if (!ctx.can("cash", "create")) return { ok: false, error: "Le remboursement se fait par la caisse : il reste inscrit « à rembourser »." };
  const s = ctxScope(ctx);
  if ("error" in s) return { ok: false, error: s.error };
  const due = (await listPendingRefunds(s.companyId, s.agencyIds)).find((r) => r.id === creditNoteId);
  return { ok: true, amount: due?.amount ?? 0, buyer: due?.buyer, counter: due?.counter };
}

export async function refundReturnAction(input: { creditNoteId: string; sessionId?: string; amount?: number }): Promise<ActionResult & { amount?: number }> {
  const ctx = await getSessionContext();
  if (!ctx) return { ok: false, error: "Session expirée." };
  if (!ctx.can("cash", "create")) return { ok: false, error: "Permission « créer » refusée sur les caisses." };
  const s = ctxScope(ctx);
  if ("error" in s) return { ok: false, error: s.error };
  try {
    const done = await refundCounterReturn(s, input);
    revalidatePath("/caisses", "layout");
    revalidatePath("/ventes", "layout");
    revalidatePath("/comptabilite", "layout");
    return { ok: true, amount: done.amount };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}

export async function closeSessionAction(input: { sessionId: string; countedAmount: number; note?: string; destination?: "bank" | "head_office" | "agency"; bankAccountId?: string; targetAgencyId?: string }): Promise<ActionResult> {
  const ctx = await getSessionContext();
  if (!ctx) return { ok: false, error: "Session expirée." };
  if (!ctx.can("cash", "close")) return { ok: false, error: "Permission « clôturer » refusée sur les caisses." };
  const s = ctxScope(ctx);
  if ("error" in s) return { ok: false, error: s.error };
  try {
    // PROMPT B : circuit CLOTURE_CAISSE éventuel — la session n'est clôturée
    // qu'après approbation (payload rejoué par le moteur).
    const req = await maybeCreateApprovalRequest({
      companyId: ctx.companyId!, documentType: "CLOTURE_CAISSE", documentId: input.sessionId,
      requesterId: ctx.dbUser?.id ?? null, agencyId: s.agencyId, amount: Math.abs(input.countedAmount),
      payload: { sessionId: input.sessionId, countedAmount: input.countedAmount, note: input.note ?? null, destination: input.destination ?? null, bankAccountId: input.bankAccountId ?? null, targetAgencyId: input.targetAgencyId ?? null },
    });
    if (req) {
      revalidatePath("/caisses", "layout");
      revalidatePath("/validation");
      return { ok: true, pending: true };
    }
    await closeCashSession(s, input);
    revalidatePath("/caisses", "layout");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}
