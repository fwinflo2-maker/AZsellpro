"use server";

import { revalidatePath } from "next/cache";
import { getSessionContext } from "@/lib/session";
import {
  closePeriod,
  deleteBudgetLine,
  runRevision,
  updateFindingStatus,
  upsertBudgetLine,
  validateEntriesBatch,
} from "@/lib/revision/store";

export interface RevisionActionResult {
  ok: boolean;
  error?: string;
  id?: string;
  count?: number;
}

const PATH = "/comptabilite/revision";

function guard(write = false) {
  return async () => {
    const ctx = await getSessionContext();
    if (!ctx) return { ok: false as const, error: "Session expirée." };
    if (!ctx.can("accounting", write ? "validate" : "view")) {
      return { ok: false as const, error: "Permission « comptabilité » insuffisante." };
    }
    return { ok: true as const, ctx };
  };
}

/** Exécute les contrôles de révision (manuel). */
export async function runControlsAction(): Promise<RevisionActionResult> {
  const g = await guard(true)();
  if (!g.ok) return g;
  try {
    const res = await runRevision(g.ctx.companyId!, g.ctx.dbUser?.id ?? null, "MANUAL");
    revalidatePath(PATH);
    return { ok: true, id: res.runId, count: res.detected };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}

/** Change le statut d'une anomalie (justifiée / résolue / rouverte). */
export async function setFindingStatusAction(
  findingId: string,
  status: "OPEN" | "JUSTIFIED" | "RESOLVED",
  comment?: string,
): Promise<RevisionActionResult> {
  const g = await guard(true)();
  if (!g.ok) return g;
  try {
    await updateFindingStatus(
      { companyId: g.ctx.companyId!, userId: g.ctx.dbUser?.id ?? null },
      findingId,
      status,
      comment,
    );
    revalidatePath(PATH);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}

/** Valide un lot d'écritures (journal + période). */
export async function validateEntriesAction(input: {
  journalId: string;
  periodStart: string; // ISO date
  periodEnd: string;
  note?: string;
}): Promise<RevisionActionResult> {
  const g = await guard(true)();
  if (!g.ok) return g;
  try {
    const batch = await validateEntriesBatch(
      { companyId: g.ctx.companyId!, userId: g.ctx.dbUser?.id ?? null },
      {
        journalId: input.journalId,
        periodStart: new Date(input.periodStart),
        periodEnd: new Date(input.periodEnd),
        note: input.note,
      },
    );
    revalidatePath(PATH);
    revalidatePath("/comptabilite", "layout");
    return { ok: true, id: batch.id, count: batch.entryCount };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}

/** Clôture un mois — bloquée par les anomalies bloquantes ouvertes. */
export async function closeMonthAction(year: number, month: number): Promise<RevisionActionResult> {
  const g = await guard(true)();
  if (!g.ok) return g;
  if (!g.ctx.hasSpecial("CLOTURER_PERIODE")) {
    return { ok: false, error: "Droit spécial « clôturer une période » requis." };
  }
  try {
    const close = await closePeriod(
      { companyId: g.ctx.companyId!, userId: g.ctx.dbUser?.id ?? null },
      year,
      month,
    );
    revalidatePath(PATH);
    return { ok: true, id: close.id };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}

/** Création / modification d'une ligne budgétaire. */
export async function saveBudgetLineAction(input: {
  id?: string;
  fiscalYearId?: string | null;
  accountId: string;
  agencyId?: string | null;
  period: string;
  amount: number;
  note?: string;
}): Promise<RevisionActionResult> {
  const ctx = await getSessionContext();
  if (!ctx) return { ok: false, error: "Session expirée." };
  if (!ctx.can("accounting", "edit") && !ctx.can("reports", "edit") && !ctx.can("reports", "create")) {
    return { ok: false, error: "Permission budgétaire insuffisante (contrôleur de gestion ou comptabilité)." };
  }
  try {
    const row = await upsertBudgetLine(
      { companyId: ctx.companyId!, userId: ctx.dbUser?.id ?? null },
      input,
    );
    revalidatePath(PATH);
    return { ok: true, id: row.id };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}

export async function deleteBudgetLineAction(id: string): Promise<RevisionActionResult> {
  const ctx = await getSessionContext();
  if (!ctx) return { ok: false, error: "Session expirée." };
  if (!ctx.can("accounting", "edit") && !ctx.can("reports", "edit") && !ctx.can("reports", "create")) {
    return { ok: false, error: "Permission budgétaire insuffisante." };
  }
  try {
    await deleteBudgetLine({ companyId: ctx.companyId!, userId: ctx.dbUser?.id ?? null }, id);
    revalidatePath(PATH);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}
