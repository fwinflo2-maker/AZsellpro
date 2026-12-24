"use server";

import { revalidatePath } from "next/cache";
import { getSessionContext, scopeAgencyIds, type SessionContext } from "@/lib/session";
import { cancelCashTransfer, declareCashTransfer, verifyCashTransfer, type TransferScope } from "@/lib/cash-transfers";
import { canVerifyTransfers } from "./rights";
import { canUseCoffre } from "@/lib/coffre";

export interface TransferResult { ok: boolean; error?: string; reference?: string }

async function run(
  allowed: (ctx: SessionContext) => boolean,
  work: (scope: TransferScope, ctx: SessionContext) => Promise<{ reference: string }>,
): Promise<TransferResult> {
  const ctx = await getSessionContext();
  if (!ctx) return { ok: false, error: "Session expirée." };
  if (!ctx.can("cash", "view") || !allowed(ctx)) return { ok: false, error: "Permission refusée." };
  try {
    const { reference } = await work({
      companyId: ctx.companyId!, agencyIds: scopeAgencyIds(ctx), allAgencyIds: ctx.agencyIds,
      coffre: canUseCoffre(ctx),
      userId: ctx.dbUser?.id ?? null, userName: ctx.dbUser?.name ?? "—",
    }, ctx);
    revalidatePath("/caisses", "layout");
    revalidatePath("/banque", "layout");
    return { ok: true, reference };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}

export async function declareTransferAction(input: { sessionId: string; targetRegisterId?: string; bankAccountId?: string; amount: number }) {
  // Depuis une caisse de facturation : banque, autre caisse, sinon le coffre.
  const destination = input.bankAccountId ? "bank" : input.targetRegisterId ? "register" : "head_office";
  // L'origine peut être toute caisse des agences autorisées, pas seulement celle de l'agence affichée.
  return run((ctx) => ctx.can("cash", "create"), (s) => declareCashTransfer({ ...s, agencyIds: s.allAgencyIds ?? s.agencyIds, coffre: false }, { ...input, destination }));
}

export async function verifyTransferAction(input: { id: string; receivingSessionId?: string }) {
  // La caissière peut aussi recevoir un envoi fait à son agence (contrôlé dans verifyCashTransfer).
  return run((ctx) => canVerifyTransfers(ctx) || ctx.can("cash", "create"), (s, ctx) => verifyCashTransfer({ ...s, cashierOnly: !canVerifyTransfers(ctx) }, input));
}

export async function cancelTransferAction(id: string) {
  return run(canVerifyTransfers, (s) => cancelCashTransfer(s, id));
}
