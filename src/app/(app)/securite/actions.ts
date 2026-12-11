"use server";

import { revalidatePath } from "next/cache";
import { getSessionContext } from "@/lib/session";
import { logAudit } from "@/lib/audit";
import { prisma } from "@/lib/prisma";
import { Prisma } from "@prisma/client";
import { generateTotpSecret, otpauthUrl, verifyTotp, generateBackupCodes, hashBackupCode } from "@/lib/totp";
import { revokeUserSession, revokeAllUserSessions } from "@/lib/security";
import { hiddenUser } from "@/lib/principal-admin";

interface SecResult { ok: boolean; error?: string; data?: Record<string, unknown> }

async function requireUser() {
  const ctx = await getSessionContext();
  if (!ctx?.dbUser || !ctx.companyId) return { ctx: null as null, error: "Session expirée." };
  return { ctx, error: null as string | null };
}

/** Étape 1 de l'activation : génère et enregistre le secret (non encore actif). */
export async function startTwoFactorSetupAction(): Promise<SecResult> {
  const { ctx, error } = await requireUser();
  if (!ctx) return { ok: false, error };
  const user = ctx.dbUser!;
  if (user.totpEnabled) return { ok: false, error: "La double authentification est déjà active." };
  const secret = generateTotpSecret();
  await prisma.user.update({ where: { id: user.id }, data: { totpSecret: secret, totpEnabled: false } });
  await logAudit({
    companyId: ctx.companyId!, userId: user.id, action: "update", entity: "user", entityId: user.id,
    detail: `${user.email} a démarré l'activation de la 2FA`,
  });
  return {
    ok: true,
    data: {
      secret,
      otpauthUrl: otpauthUrl(secret, user.email),
      // Secret affiché pour saisie manuelle dans l'application.
    },
  };
}

/** Étape 2 : confirme avec un code → active la 2FA et retourne les codes de secours (une fois). */
export async function confirmTwoFactorAction(code: string): Promise<SecResult> {
  const { ctx, error } = await requireUser();
  if (!ctx) return { ok: false, error };
  const user = await prisma.user.findUnique({ where: { id: ctx.dbUser!.id } });
  if (!user?.totpSecret) return { ok: false, error: "Aucun secret en cours — relancez la configuration." };
  if (!verifyTotp(user.totpSecret, code)) return { ok: false, error: "Code invalide — vérifiez l'heure de votre appareil et réessayez." };

  const backupCodes = generateBackupCodes(8);
  await prisma.user.update({
    where: { id: user.id },
    data: { totpEnabled: true, backupCodes: backupCodes.map(hashBackupCode) },
  });
  await logAudit({
    companyId: ctx.companyId!, userId: user.id, action: "update", entity: "user", entityId: user.id,
    detail: `${user.email} a activé la double authentification (2FA)`,
  });
  revalidatePath("/securite");
  return { ok: true, data: { backupCodes } };
}

/** Désactive la 2FA — exige un code TOTP valide ou un code de secours. */
export async function disableTwoFactorAction(code: string): Promise<SecResult> {
  const { ctx, error } = await requireUser();
  if (!ctx) return { ok: false, error };
  const user = await prisma.user.findUnique({ where: { id: ctx.dbUser!.id } });
  if (!user?.totpEnabled || !user.totpSecret) return { ok: false, error: "La 2FA n'est pas active." };

  let ok = verifyTotp(user.totpSecret, code);
  if (!ok && user.backupCodes) {
    const hashes = user.backupCodes as string[];
    const idx = hashes.indexOf(hashBackupCode(code));
    if (idx >= 0) {
      await prisma.user.update({ where: { id: user.id }, data: { backupCodes: hashes.filter((_, i) => i !== idx) } });
      ok = true;
    }
  }
  if (!ok) return { ok: false, error: "Code invalide." };

  await prisma.user.update({
    where: { id: user.id },
    data: { totpEnabled: false, totpSecret: null, backupCodes: Prisma.DbNull },
  });
  await logAudit({
    companyId: ctx.companyId!, userId: user.id, action: "update", entity: "user", entityId: user.id,
    detail: `${user.email} a désactivé la double authentification`,
  });
  revalidatePath("/securite");
  return { ok: true };
}

/** Régénère les codes de secours (les anciens sont invalidés). */
export async function regenerateBackupCodesAction(code: string): Promise<SecResult> {
  const { ctx, error } = await requireUser();
  if (!ctx) return { ok: false, error };
  const user = await prisma.user.findUnique({ where: { id: ctx.dbUser!.id } });
  if (!user?.totpEnabled || !user.totpSecret) return { ok: false, error: "La 2FA n'est pas active." };
  if (!verifyTotp(user.totpSecret, code)) return { ok: false, error: "Code invalide." };
  const backupCodes = generateBackupCodes(8);
  await prisma.user.update({ where: { id: user.id }, data: { backupCodes: backupCodes.map(hashBackupCode) } });
  await logAudit({
    companyId: ctx.companyId!, userId: user.id, action: "update", entity: "user", entityId: user.id,
    detail: `${user.email} a régénéré ses codes de secours`,
  });
  return { ok: true, data: { backupCodes } };
}

/** Révoque une de mes sessions. */
export async function revokeOwnSessionAction(sessionId: string): Promise<SecResult> {
  const { ctx, error } = await requireUser();
  if (!ctx) return { ok: false, error };
  await revokeUserSession(sessionId, ctx.dbUser!.id);
  await logAudit({
    companyId: ctx.companyId!, userId: ctx.dbUser!.id, action: "revoke_session", entity: "user_session", entityId: sessionId,
    detail: `${ctx.dbUser!.email} a révoqué une de ses sessions`,
  });
  revalidatePath("/securite");
  return { ok: true };
}

/** Révoque toutes mes autres sessions (la session courante est conservée). */
export async function revokeOtherSessionsAction(): Promise<SecResult> {
  const { ctx, error } = await requireUser();
  if (!ctx) return { ok: false, error };
  await prisma.userSession.updateMany({
    where: { userId: ctx.dbUser!.id, revokedAt: null, ...(ctx.sessionId ? { id: { not: ctx.sessionId } } : {}) },
    data: { revokedAt: new Date() },
  });
  await logAudit({
    companyId: ctx.companyId!, userId: ctx.dbUser!.id, action: "revoke_sessions", entity: "user", entityId: ctx.dbUser!.id,
    detail: `${ctx.dbUser!.email} a révoqué toutes ses autres sessions`,
  });
  revalidatePath("/securite");
  return { ok: true };
}

/** Admin : révoque toutes les sessions d'un utilisateur. */
export async function adminRevokeUserSessionsAction(userId: string): Promise<SecResult> {
  const { ctx, error } = await requireUser();
  if (!ctx || !ctx.can("administration", "edit")) return { ok: false, error: error ?? "Droit insuffisant." };
  const target = await prisma.user.findFirst({ where: { id: userId, companyId: ctx.companyId!, ...hiddenUser } });
  if (!target) return { ok: false, error: "Utilisateur introuvable." };
  await revokeAllUserSessions(userId);
  await logAudit({
    companyId: ctx.companyId!, userId: ctx.dbUser!.id, action: "revoke_sessions", entity: "user", entityId: userId,
    detail: `Sessions de ${target.email} révoquées par ${ctx.dbUser!.email}`,
  });
  revalidatePath("/administration/securite");
  return { ok: true };
}
