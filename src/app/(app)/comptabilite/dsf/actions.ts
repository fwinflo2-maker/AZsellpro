"use server";

import { revalidatePath } from "next/cache";
import { getSessionContext } from "@/lib/session";
import {
  addDsfValidation,
  arreterLiasse,
  deleteDsfMappingRule,
  upsertDsfMappingRule,
  upsertDsfNote,
} from "@/lib/dsf/store";

export interface DsfActionResult {
  ok: boolean;
  error?: string;
  id?: string;
}

const DSF_PATH = "/comptabilite/dsf";

function guard(ctx: Awaited<ReturnType<typeof getSessionContext>>, write = false) {
  if (!ctx) return { ok: false as const, error: "Session expirée." };
  if (!ctx.can("accounting", write ? "edit" : "view")) {
    return { ok: false as const, error: "Permission « comptabilité » insuffisante." };
  }
  return { ok: true as const, ctx };
}

export async function arreterLiasseAction(fiscalYearId: string): Promise<DsfActionResult> {
  const g = guard(await getSessionContext());
  if (!g.ok) return g;
  if (!g.ctx.hasSpecial("CLOTURER_PERIODE")) {
    return { ok: false, error: "Droit spécial « clôturer une période » (CLOTURER_PERIODE) requis pour arrêter la liasse." };
  }
  try {
    const res = await arreterLiasse(
      { companyId: g.ctx.companyId!, dbUser: g.ctx.dbUser },
      fiscalYearId,
    );
    if (!res.ok) return { ok: false, error: res.error };
    revalidatePath(DSF_PATH);
    return { ok: true, id: res.statementId };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}

export async function saveMappingRuleAction(input: {
  accountCode: string;
  sheet: string;
  poste: string;
  sign?: number;
  note?: string;
}): Promise<DsfActionResult> {
  const g = guard(await getSessionContext(), true);
  if (!g.ok) return g;
  try {
    const rule = await upsertDsfMappingRule(
      { companyId: g.ctx.companyId!, dbUser: g.ctx.dbUser },
      input,
    );
    revalidatePath(`${DSF_PATH}/correspondances`);
    return { ok: true, id: rule.id };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}

export async function deleteMappingRuleAction(id: string): Promise<DsfActionResult> {
  const g = guard(await getSessionContext(), true);
  if (!g.ok) return g;
  try {
    await deleteDsfMappingRule({ companyId: g.ctx.companyId!, dbUser: g.ctx.dbUser }, id);
    revalidatePath(`${DSF_PATH}/correspondances`);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}

export async function saveNoteAction(input: {
  id?: string;
  fiscalYearId?: string | null;
  ref: string;
  title: string;
  body?: string | null;
  sortOrder?: number;
}): Promise<DsfActionResult> {
  const g = guard(await getSessionContext(), true);
  if (!g.ok) return g;
  try {
    const note = await upsertDsfNote(
      { companyId: g.ctx.companyId!, dbUser: g.ctx.dbUser },
      input,
    );
    revalidatePath(`${DSF_PATH}/notes`);
    return { ok: true, id: note.id };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}

export async function addValidationAction(input: {
  statementId: string;
  expertName: string;
  expertRole?: string;
  status: "VALIDE" | "ECART";
  findings?: string;
}): Promise<DsfActionResult> {
  const g = guard(await getSessionContext(), true);
  if (!g.ok) return g;
  try {
    const v = await addDsfValidation(
      { companyId: g.ctx.companyId!, dbUser: g.ctx.dbUser },
      input,
    );
    revalidatePath(`${DSF_PATH}/validation`);
    return { ok: true, id: v.id };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}
