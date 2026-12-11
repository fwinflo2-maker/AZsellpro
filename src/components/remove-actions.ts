"use server";

import { revalidatePath } from "next/cache";
import { getSessionContext, scopeAgencyIds, type SessionContext } from "@/lib/session";
import { removeRecord, type RemovalKind } from "@/lib/removal";

const ALLOWED: Record<RemovalKind, (c: SessionContext) => boolean> = {
  item: (c) => c.can("stock", "delete"),
  customer: (c) => c.can("tiers", "delete"),
  supplier: (c) => c.can("tiers", "delete"),
  agency: (c) => c.canManageAgencies && c.profile.scope !== "agency" && c.can("administration", "delete"),
  account: (c) => c.can("administration", "delete"),
  taxRate: (c) => c.can("administration", "delete"),
  currency: (c) => c.can("administration", "delete"),
  fixedAsset: (c) => c.can("immobilisations", "delete") || c.can("accounting", "delete"),
  salesDraft: (c) => c.can("sales", "delete") || c.can("sales", "cancel"),
  purchaseDraft: (c) => c.can("purchases", "delete") || c.can("purchases", "cancel"),
};

export async function removeRecordAction(kind: RemovalKind, id: string): Promise<{ ok: boolean; message: string }> {
  const ctx = await getSessionContext();
  if (!ctx) return { ok: false, message: "Session expirée." };
  if (!ALLOWED[kind]?.(ctx)) return { ok: false, message: "Votre profil n'a pas le droit de supprimer cet élément." };
  try {
    const message = await removeRecord({ companyId: ctx.companyId!, agencyIds: scopeAgencyIds(ctx), userId: ctx.dbUser?.id ?? null }, kind, id);
    revalidatePath("/", "layout");
    return { ok: true, message };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Suppression impossible." };
  }
}
