"use server";

// Opérations de la caisse coffre. Chaque action revérifie le droit d'accès,
// puis réutilise les services existants (mouvement de caisse, versement,
// opération bancaire, règlement fournisseur) sur la session du coffre.

import { revalidatePath } from "next/cache";
import { getSessionContext, type SessionContext } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { canUseCoffre, ensureCoffre, type Coffre } from "@/lib/coffre";
import { addCashMovement } from "@/lib/cash";
import { declareCashTransfer, verifyCashTransfer } from "@/lib/cash-transfers";
import { bankOperation } from "@/lib/bank";
import { paySupplierInvoice } from "@/lib/purchases";
import { maybeCreateApprovalRequest } from "@/lib/approvals";

export interface CoffreResult {
  ok: boolean;
  error?: string;
  message?: string;
}

async function run(work: (ctx: SessionContext, coffre: Coffre) => Promise<string>): Promise<CoffreResult> {
  const ctx = await getSessionContext();
  if (!ctx?.companyId) return { ok: false, error: "Session expirée." };
  if (!canUseCoffre(ctx)) return { ok: false, error: "La caisse coffre est réservée à la comptabilité et à la trésorerie." };
  try {
    const coffre = await ensureCoffre(ctx.companyId, ctx.dbUser?.id);
    if (!ctx.agencyIds.includes(coffre.agencyId)) return { ok: false, error: `La caisse coffre est rattachée à ${coffre.agencyName}, hors de votre périmètre.` };
    const message = await work(ctx, coffre);
    for (const path of ["/caisse-coffre", "/caisses", "/banque", "/achats"]) revalidatePath(path, "layout");
    return { ok: true, message };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}

const transferScope = (ctx: SessionContext) => ({
  companyId: ctx.companyId!, agencyIds: ctx.agencyIds, allAgencyIds: ctx.agencyIds,
  userId: ctx.dbUser?.id ?? null, userName: ctx.dbUser?.name ?? "—", coffre: true,
});

/** Dépense payée par le coffre (compte de charge SYSCOHADA) ou autre entrée d'espèces. */
export async function coffreMovementAction(input: { direction: "IN" | "OUT"; accountCode: string; amount: number; reason: string; beneficiaryName?: string; beneficiaryPhone?: string }): Promise<CoffreResult> {
  return run(async (ctx, coffre) => {
    if (!ctx.can("cash", "create") && !ctx.can("accounting", "create")) throw new Error("Permission « créer » refusée.");
    if (!input.accountCode) throw new Error("Choisissez le code SYSCOHADA.");
    const direction = input.direction === "IN" ? "IN" as const : "OUT" as const;
    await addCashMovement(
      { companyId: ctx.companyId!, agencyId: coffre.agencyId, userId: ctx.dbUser?.id ?? null },
      { sessionId: coffre.sessionId, direction, amount: Number(input.amount), reason: input.reason.trim() || undefined, accountCode: input.accountCode, beneficiaryName: input.beneficiaryName, beneficiaryPhone: input.beneficiaryPhone, coffre: true },
    );
    return direction === "OUT" ? "Dépense enregistrée et comptabilisée." : "Entrée enregistrée et comptabilisée.";
  });
}

/** Sortie du coffre vers une caisse ou un compte bancaire : réception à confirmer. */
export async function coffreTransferAction(input: { destination: "bank" | "agency"; bankAccountId?: string; targetRegisterId?: string; amount: number; slip?: string }): Promise<CoffreResult> {
  return run(async (ctx, coffre) => {
    if (input.destination !== "bank" && input.destination !== "agency") throw new Error("Destination invalide.");
    if (input.destination === "agency" && !input.targetRegisterId) throw new Error("Choisissez la caisse de destination.");
    const t = await declareCashTransfer(transferScope(ctx), { ...input, sessionId: coffre.sessionId });
    return `Transfert ${t.reference} enregistré : la réception est à confirmer.`;
  });
}

/** Réception au coffre des recettes d'une agence, ou confirmation d'un dépôt en banque parti du coffre. */
export async function coffreConfirmAction(id: string): Promise<CoffreResult> {
  return run(async (ctx) => {
    const t = await verifyCashTransfer(transferScope(ctx), { id });
    return `Réception ${t.reference} confirmée.`;
  });
}

const WITHDRAWAL_MODES = { cheque: "Chèque", virement: "Virement", especes: "Espèces (cash)" } as const;

/** Retrait bancaire qui alimente le coffre : 571 / 521. */
export async function coffreWithdrawalAction(input: { accountId: string; amount: number; mode: keyof typeof WITHDRAWAL_MODES; reference?: string; label?: string }): Promise<CoffreResult> {
  return run(async (ctx, coffre) => {
    const mode = WITHDRAWAL_MODES[input.mode];
    if (!mode) throw new Error("Choisissez le mode de retrait.");
    const reference = input.reference?.trim();
    if (input.mode === "cheque" && !reference) throw new Error("Saisissez le numéro du chèque.");
    const label = [`${mode}${reference ? ` n° ${reference}` : ""}`, input.label?.trim()].filter(Boolean).join(" — ");
    const ref = await bankOperation(
      { companyId: ctx.companyId!, agencyIds: ctx.agencyIds, userId: ctx.dbUser?.id ?? null },
      { type: "withdrawal", accountId: input.accountId, sessionId: coffre.sessionId, amount: Number(input.amount), label },
    );
    return `Retrait enregistré${ref ? ` (${ref})` : ""} : les fonds sont dans la caisse coffre.`;
  });
}

/** Règlement d'une facture fournisseur en espèces, sorties du coffre. */
export async function coffreSupplierAction(input: { invoiceId: string; amount: number }): Promise<CoffreResult> {
  return run(async (ctx, coffre) => {
    const invoice = await prisma.supplierInvoice.findFirst({
      where: { id: input.invoiceId, companyId: ctx.companyId!, agencyId: { in: ctx.agencyIds } },
      select: { agencyId: true },
    });
    if (!invoice) throw new Error("Choisissez la facture fournisseur à régler.");
    const amount = Number(input.amount);
    const payment = { invoiceId: input.invoiceId, method: "cash" as const, amount, cashSessionId: coffre.sessionId };
    const req = await maybeCreateApprovalRequest({
      companyId: ctx.companyId!, documentType: "PAIEMENT", documentId: input.invoiceId,
      requesterId: ctx.dbUser?.id ?? null, agencyId: invoice.agencyId, amount,
      payload: { kind: "supplier", ...payment, reference: null },
    });
    if (req) return "Règlement soumis au circuit de validation : il sera appliqué après approbation.";
    await paySupplierInvoice({ companyId: ctx.companyId!, agencyId: invoice.agencyId, userId: ctx.dbUser?.id ?? null }, payment);
    return "Règlement fournisseur enregistré depuis la caisse coffre.";
  });
}
