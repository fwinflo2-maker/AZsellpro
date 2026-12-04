"use server";

import { revalidatePath } from "next/cache";
import { getSessionContext } from "@/lib/session";
import { closeFiscalYear, reopenFiscalYear, reverseJournalEntry } from "@/lib/compta";

export interface ActionResult {
  ok: boolean;
  error?: string;
}

export async function closeFiscalYearAction(fiscalYearId: string): Promise<ActionResult> {
  const ctx = await getSessionContext();
  if (!ctx) return { ok: false, error: "Session expirée." };
  if (!ctx.can("accounting", "close")) {
    return { ok: false, error: "Permission « clôturer » refusée sur la comptabilité." };
  }
  if (!ctx.hasSpecial("CLOTURER_PERIODE")) {
    return { ok: false, error: "Droit spécial « clôturer une période » requis." };
  }
  try {
    await closeFiscalYear(ctx.companyId!, fiscalYearId, ctx.dbUser?.id ?? null);
    revalidatePath("/comptabilite");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}

export async function reopenFiscalYearAction(fiscalYearId: string, reason?: string): Promise<ActionResult> {
  const ctx = await getSessionContext();
  if (!ctx) return { ok: false, error: "Session expirée." };
  if (!ctx.can("accounting", "reopen")) {
    return { ok: false, error: "Permission « rouvrir » refusée sur la comptabilité." };
  }
  if (!ctx.hasSpecial("ROUVRIR_PERIODE")) {
    return { ok: false, error: "Droit spécial « rouvrir une période » requis." };
  }
  try {
    await reopenFiscalYear(ctx.companyId!, fiscalYearId, ctx.dbUser?.id ?? null, reason);
    revalidatePath("/comptabilite");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}

export async function reverseEntryAction(entryId: string): Promise<ActionResult> {
  const ctx = await getSessionContext();
  if (!ctx) return { ok: false, error: "Session expirée." };
  if (!ctx.hasSpecial("EXTOURNER_ECRITURE")) {
    return { ok: false, error: "Droit spécial « extourner une écriture » requis." };
  }
  try {
    await reverseJournalEntry(ctx.companyId!, entryId, ctx.dbUser?.id ?? null);
    revalidatePath("/comptabilite");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}
