"use server";

import { revalidatePath } from "next/cache";
import { grantPortalAccess, setPortalEnabled } from "@/lib/customer-portal";
import { logAudit } from "@/lib/audit";
import { syncAuxLabel } from "@/lib/tiers-accounts";
import { getSessionContext } from "@/lib/session";
import { isCashier } from "@/lib/classic-home";
import { upsertTiers, setTiersActive, type TiersInput } from "@/lib/tiers";
import { saveCustomerFiscal, type CustomerFiscal } from "@/lib/sfec";

export interface ActionResult {
  ok: boolean;
  error?: string;
}

function scope(ctx: NonNullable<Awaited<ReturnType<typeof getSessionContext>>>) {
  return { companyId: ctx.companyId!, userId: ctx.dbUser?.id ?? null };
}

function canTiers(ctx: NonNullable<Awaited<ReturnType<typeof getSessionContext>>>, action: "create" | "edit" | "delete") {
  // Tiers = module dédié « tiers » ou union historique ventes/achats.
  return ctx.can("tiers", action) || ctx.can("sales", action) || ctx.can("purchases", action);
}

export async function saveTiersAction(input: TiersInput & { id?: string; fiscal?: CustomerFiscal }): Promise<ActionResult> {
  const ctx = await getSessionContext();
  if (!ctx) return { ok: false, error: "Session expirée." };
  const needed = input.id ? "edit" : "create";
  if (!canTiers(ctx, needed)) return { ok: false, error: "Permission refusée sur les tiers." };
  // Caissière : fiches clients seulement, sans solde d'ouverture (écriture comptable).
  if (isCashier(ctx)) {
    if (input.kind !== "customer") return { ok: false, error: "Ce profil ne crée que des clients." };
    input = { ...input, openingBalance: 0 };
  }
  try {
    const row = await upsertTiers(scope(ctx), input, input.id);
    if (row && input.kind === "customer" && input.fiscal) await saveCustomerFiscal(ctx.companyId!, row.id, input.fiscal, ctx.dbUser?.id ?? null);
    if (input.id && row) await syncAuxLabel(ctx.companyId!, input.kind === "supplier" ? "supplier" : "customer", row.id, row.name, row.code);
    for (const p of ["/tiers", "/clients", "/fournisseurs"]) revalidatePath(p);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}

export async function toggleTiersAction(kind: "customer" | "supplier", id: string, isActive: boolean): Promise<ActionResult> {
  const ctx = await getSessionContext();
  if (!ctx) return { ok: false, error: "Session expirée." };
  if (!canTiers(ctx, isActive ? "edit" : "delete")) return { ok: false, error: "Permission refusée sur les tiers." };
  try {
    await setTiersActive(scope(ctx), kind, id, isActive);
    for (const p of ["/tiers", "/clients", "/fournisseurs"]) revalidatePath(p);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}

// ─── Accès au portail client ─────────────────────────────────────────────────

export async function grantPortalAccessAction(customerId: string, email: string): Promise<ActionResult & { email?: string; password?: string }> {
  const ctx = await getSessionContext();
  if (!ctx?.companyId) return { ok: false, error: "Session expirée." };
  if (!canTiers(ctx, "edit")) return { ok: false, error: "Permission refusée sur les tiers." };
  try {
    const res = await grantPortalAccess(ctx.companyId, customerId, email, ctx.dbUser?.id);
    await logAudit({
      companyId: ctx.companyId, userId: ctx.dbUser?.id ?? null, action: "update", entity: "customer", entityId: customerId,
      detail: `Accès espace client créé / réinitialisé (${res.email})`,
    });
    revalidatePath("/clients");
    // Depuis la fiche, un mot de passe est toujours généré.
    return { ok: true, email: res.email, password: res.password ?? undefined };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}

export async function setPortalEnabledAction(customerId: string, enabled: boolean): Promise<ActionResult> {
  const ctx = await getSessionContext();
  if (!ctx?.companyId) return { ok: false, error: "Session expirée." };
  if (!canTiers(ctx, "edit")) return { ok: false, error: "Permission refusée sur les tiers." };
  try {
    await setPortalEnabled(ctx.companyId, customerId, enabled, ctx.dbUser?.id);
    await logAudit({
      companyId: ctx.companyId, userId: ctx.dbUser?.id ?? null, action: enabled ? "reactivate" : "deactivate", entity: "customer", entityId: customerId,
      detail: `Accès espace client ${enabled ? "réactivé" : "désactivé"}`,
    });
    revalidatePath("/clients");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}
