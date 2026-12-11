"use server";

import { revalidatePath } from "next/cache";
import { getSessionContext } from "@/lib/session";
import { logAudit } from "@/lib/audit";
import { prisma } from "@/lib/prisma";
import { setSetting } from "@/lib/settings";
import { notifySecurity } from "@/lib/security";
import { reactivateDevice, revokeDevice } from "@/lib/sync-server";
import { hiddenRole } from "@/lib/principal-admin";

interface SecResult { ok: boolean; error?: string }

async function requireSecAdmin() {
  const ctx = await getSessionContext();
  if (!ctx?.companyId) return { ctx: null as null, error: "Session requise." };
  // La politique de sécurité et les appareils sont nationaux : périmètre entreprise.
  if (ctx.profile.scope === "agency") {
    return { ctx: null as null, error: "La sécurité est réservée au coordinateur de l'entreprise." };
  }
  if (!ctx.can("administration", "edit")) return { ctx: null as null, error: "Droit « administration:edit » requis." };
  return { ctx, error: null as string | null };
}

/** Politique de sécurité de l'entreprise (PROMPT D §3, §2). */
export async function saveSecurityPolicyAction(input: {
  passwordMinLength: number;
  complexity: string[]; // upper | lower | digit | special
  passwordMaxAgeDays: number;
  passwordHistoryCount: number;
  sessionIdleMinutes: number;
}): Promise<SecResult> {
  const { ctx, error } = await requireSecAdmin();
  if (!ctx) return { ok: false, error };

  const min = Math.min(64, Math.max(6, Math.round(input.passwordMinLength) || 8));
  const maxAge = Math.min(3650, Math.max(0, Math.round(input.passwordMaxAgeDays) || 0));
  const hist = Math.min(20, Math.max(0, Math.round(input.passwordHistoryCount) || 0));
  const idle = Math.min(10080, Math.max(5, Math.round(input.sessionIdleMinutes) || 240));
  const complexity = input.complexity.filter((c) => ["upper", "lower", "digit", "special"].includes(c));

  const sctx = { companyId: ctx.companyId!, dbUser: ctx.dbUser ?? null };
  await setSetting(sctx, "security.passwordMinLength", min, { sensitive: true });
  await setSetting(sctx, "security.passwordComplexity", complexity.join(","), { sensitive: true });
  await setSetting(sctx, "security.passwordMaxAgeDays", maxAge, { sensitive: true });
  await setSetting(sctx, "security.passwordHistoryCount", hist, { sensitive: true });
  await setSetting(sctx, "security.sessionIdleMinutes", idle, { sensitive: true });
  await logAudit({
    companyId: ctx.companyId!, userId: ctx.dbUser?.id, action: "update", entity: "company_setting",
    detail: `Politique de sécurité : MDP ≥${min}, complexité [${complexity.join(",")}], durée ${maxAge}j, historique ${hist}, inactivité ${idle}min`,
  });
  revalidatePath("/administration/securite");
  return { ok: true };
}

/** Imposer ou lever la 2FA obligatoire sur un profil (PROMPT D §1). */
export async function toggleRoleTwoFactorAction(roleId: string, required: boolean): Promise<SecResult> {
  const { ctx, error } = await requireSecAdmin();
  if (!ctx) return { ok: false, error };
  const role = await prisma.role.findFirst({ where: { id: roleId, OR: [{ companyId: ctx.companyId! }, { companyId: null }], ...hiddenRole } });
  if (!role) return { ok: false, error: "Profil introuvable." };
  await prisma.role.update({ where: { id: role.id }, data: { requiresTwoFactor: required } });
  await logAudit({
    companyId: ctx.companyId!, userId: ctx.dbUser?.id, action: "update", entity: "role", entityId: role.id,
    detail: `2FA ${required ? "rendue obligatoire" : "rendue optionnelle"} pour le profil « ${role.name} »`,
  });
  if (required) {
    const affected = await prisma.user.count({ where: { companyId: ctx.companyId!, isActive: true, roleId: role.id, totpEnabled: false } });
    if (affected > 0) {
      await notifySecurity(ctx.companyId!, "rights_change", "2FA obligatoire sur un profil", `Le profil « ${role.name} » exige désormais la 2FA — ${affected} compte(s) concerné(s) devront la configurer.`);
    }
  }
  revalidatePath("/administration/securite");
  return { ok: true };
}

export async function revokeDeviceAction(deviceId: string): Promise<SecResult> {
  const { ctx, error } = await requireSecAdmin();
  if (!ctx) return { ok: false, error };
  try {
    await revokeDevice(ctx.companyId!, deviceId, ctx.dbUser?.id ?? null);
    revalidatePath("/administration/securite");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}

export async function reactivateDeviceAction(deviceId: string): Promise<SecResult> {
  const { ctx, error } = await requireSecAdmin();
  if (!ctx) return { ok: false, error };
  try {
    await reactivateDevice(ctx.companyId!, deviceId, ctx.dbUser?.id ?? null);
    revalidatePath("/administration/securite");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}
