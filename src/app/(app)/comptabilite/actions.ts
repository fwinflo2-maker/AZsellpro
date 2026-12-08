"use server";

import { revalidatePath } from "next/cache";
import { getSessionContext } from "@/lib/session";
import {
  autoLetterAccount,
  closeFiscalYear,
  letterEntryLines,
  reopenFiscalYear,
  reverseJournalEntry,
  unletterEntryLines,
} from "@/lib/compta";

export interface ActionResult {
  ok: boolean;
  error?: string;
  message?: string;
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
    revalidatePath("/comptabilite", "layout");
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
    revalidatePath("/comptabilite", "layout");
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
    revalidatePath("/comptabilite", "layout");
    return { ok: true, message: "Écriture extournée." };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}

export async function letterLinesAction(lineIds: string[]): Promise<ActionResult> {
  const ctx = await getSessionContext();
  if (!ctx) return { ok: false, error: "Session expirée." };
  if (!ctx.can("accounting", "edit")) {
    return { ok: false, error: "Permission « modifier » refusée sur la comptabilité." };
  }
  try {
    const res = await letterEntryLines(ctx.companyId!, lineIds, ctx.dbUser?.id ?? null);
    revalidatePath("/comptabilite", "layout");
    return { ok: true, message: `Lettrage ${res.code} appliqué (${res.count} lignes).` };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur de lettrage." };
  }
}

export async function unletterCodeAction(accountId: string, code: string): Promise<ActionResult> {
  const ctx = await getSessionContext();
  if (!ctx) return { ok: false, error: "Session expirée." };
  if (!ctx.can("accounting", "edit")) {
    return { ok: false, error: "Permission « modifier » refusée sur la comptabilité." };
  }
  try {
    const res = await unletterEntryLines(ctx.companyId!, accountId, code, ctx.dbUser?.id ?? null);
    revalidatePath("/comptabilite", "layout");
    return { ok: true, message: `Code ${code} délettré (${res.count} lignes).` };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur de délettrage." };
  }
}

export async function autoLetterAction(accountId: string): Promise<ActionResult> {
  const ctx = await getSessionContext();
  if (!ctx) return { ok: false, error: "Session expirée." };
  if (!ctx.can("accounting", "edit")) {
    return { ok: false, error: "Permission « modifier » refusée sur la comptabilité." };
  }
  try {
    const res = await autoLetterAccount(ctx.companyId!, accountId, ctx.dbUser?.id ?? null);
    revalidatePath("/comptabilite", "layout");
    return {
      ok: true,
      message: res.groups > 0
        ? `Auto-lettrage terminé : ${res.groups} groupe(s), ${res.lines} ligne(s).`
        : "Aucun rapprochement automatique détecté.",
    };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur d'auto-lettrage." };
  }
}
