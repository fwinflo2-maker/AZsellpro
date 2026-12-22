"use server";

import { revalidatePath } from "next/cache";
import { getSessionContext } from "@/lib/session";
import { bankOperation, createBankAccount, removeBankAccount, updateBankAccount, setStatementBalance, setTransactionReconciled, type BankScope } from "@/lib/bank";
import { scopeAgencyIds } from "@/lib/session";
import { cancelCheckDeposit, depositChecks, type DepositScope } from "@/lib/check-deposits";

export interface ActionResult {
  ok: boolean;
  error?: string;
  reference?: string;
}

type Ctx = NonNullable<Awaited<ReturnType<typeof getSessionContext>>>;

function guard(ctx: Ctx, action: "view" | "create" | "edit" | "delete") {
  return ctx.can("bank", action) ? null : "Permission refusée sur le module banque.";
}

function scope(ctx: Ctx): BankScope {
  return { companyId: ctx.companyId!, agencyIds: scopeAgencyIds(ctx), userId: ctx.dbUser?.id ?? null };
}

function depositScope(ctx: Ctx): DepositScope {
  return { ...scope(ctx), userName: ctx.dbUser?.name ?? "—" };
}

export async function depositChecksAction(input: { accountId: string; paymentIds: string[]; date: string }): Promise<ActionResult> {
  const ctx = await getSessionContext();
  if (!ctx) return { ok: false, error: "Session expirée." };
  const err = guard(ctx, "create");
  if (err) return { ok: false, error: err };
  try {
    const ref = await depositChecks(depositScope(ctx), input);
    revalidatePath("/banque", "layout");
    return { ok: true, reference: ref };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}

export async function cancelCheckDepositAction(id: string): Promise<ActionResult> {
  const ctx = await getSessionContext();
  if (!ctx) return { ok: false, error: "Session expirée." };
  const err = guard(ctx, "edit");
  if (err) return { ok: false, error: err };
  try {
    const ref = await cancelCheckDeposit(depositScope(ctx), id);
    revalidatePath("/banque", "layout");
    return { ok: true, reference: ref };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}

export async function createAccountAction(input: {
  name: string; bankName?: string; accountNumber?: string; agencyId?: string; openingBalance?: number;
}): Promise<ActionResult> {
  const ctx = await getSessionContext();
  if (!ctx) return { ok: false, error: "Session expirée." };
  const err = guard(ctx, "create");
  if (err) return { ok: false, error: err };
  try {
    await createBankAccount(scope(ctx), input);
    revalidatePath("/banque", "layout");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}

export async function updateAccountAction(accountId: string, input: { name: string; bankName?: string; accountNumber?: string }): Promise<ActionResult> {
  const ctx = await getSessionContext();
  if (!ctx) return { ok: false, error: "Session expirée." };
  const err = guard(ctx, "edit");
  if (err) return { ok: false, error: err };
  try {
    await updateBankAccount(scope(ctx), accountId, input);
    revalidatePath("/banque", "layout");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}

export async function removeAccountAction(accountId: string): Promise<ActionResult> {
  const ctx = await getSessionContext();
  if (!ctx) return { ok: false, error: "Session expirée." };
  const err = guard(ctx, "delete");
  if (err) return { ok: false, error: err };
  try {
    const result = await removeBankAccount(scope(ctx), accountId);
    revalidatePath("/banque", "layout");
    return { ok: true, reference: result };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}

export async function bankOpAction(input: {
  type: "receipt" | "expense" | "withdrawal" | "transfer" | "fee";
  accountId: string; targetAccountId?: string; amount: number; label?: string; counterpart?: string; sessionId?: string;
}): Promise<ActionResult> {
  const ctx = await getSessionContext();
  if (!ctx) return { ok: false, error: "Session expirée." };
  const err = guard(ctx, "create");
  if (err) return { ok: false, error: err };
  try {
    const ref = await bankOperation(scope(ctx), input);
    revalidatePath("/banque", "layout");
    return { ok: true, reference: ref };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}

export async function setStatementAction(accountId: string, balance: number, date?: string): Promise<ActionResult> {
  const ctx = await getSessionContext();
  if (!ctx) return { ok: false, error: "Session expirée." };
  const err = guard(ctx, "edit");
  if (err) return { ok: false, error: err };
  try {
    await setStatementBalance(scope(ctx), accountId, balance, date ? new Date(date) : undefined);
    revalidatePath("/banque", "layout");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}

export async function reconcileAction(transactionId: string, reconciled: boolean): Promise<ActionResult> {
  const ctx = await getSessionContext();
  if (!ctx) return { ok: false, error: "Session expirée." };
  const err = guard(ctx, "edit");
  if (err) return { ok: false, error: err };
  try {
    await setTransactionReconciled(scope(ctx), transactionId, reconciled);
    revalidatePath("/banque", "layout");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}
