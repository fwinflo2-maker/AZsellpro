"use server";

import { revalidatePath } from "next/cache";
import { getSessionContext } from "@/lib/session";
import { recordDunning } from "@/lib/dunning";

export async function recordDunningAction(customerId: string, level: number, channel: string): Promise<{ ok: boolean; error?: string }> {
  const ctx = await getSessionContext();
  if (!ctx?.companyId) return { ok: false, error: "Session expirée." };
  if (!(ctx.can("sales", "edit") || ctx.can("sales", "create") || ctx.can("accounting", "edit") || ctx.can("tiers", "edit"))) {
    return { ok: false, error: "Permission refusée." };
  }
  try {
    await recordDunning(ctx, customerId, level, channel);
    revalidatePath("/relances");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}
