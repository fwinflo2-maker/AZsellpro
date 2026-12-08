"use server";

import { revalidatePath } from "next/cache";
import { getSessionContext } from "@/lib/session";
import { postManualEntry, type ManualEntryInput } from "@/lib/manual-entry";

export async function postManualEntryAction(input: ManualEntryInput): Promise<{ ok: boolean; error?: string; reference?: string }> {
  const ctx = await getSessionContext();
  if (!ctx?.companyId) return { ok: false, error: "Session expirée." };
  if (!ctx.can("accounting", "create")) return { ok: false, error: "Permission « créer » refusée sur la comptabilité." };
  try {
    const res = await postManualEntry(
      { companyId: ctx.companyId, userId: ctx.dbUser?.id ?? null },
      { ...input, agencyId: input.agencyId ?? ctx.agency?.id ?? null },
    );
    revalidatePath("/comptabilite", "layout");
    revalidatePath("/creances-dettes");
    return { ok: true, reference: res.reference };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}
