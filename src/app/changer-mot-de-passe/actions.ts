"use server";

import bcrypt from "bcryptjs";
import { revalidatePath } from "next/cache";
import { getSessionContext } from "@/lib/session";
import { logAudit } from "@/lib/audit";
import { prisma } from "@/lib/prisma";
import {
  getPasswordPolicy, validatePassword, isPasswordReused,
  recordPasswordHistory, revokeAllUserSessions,
} from "@/lib/security";

export interface PasswordChangeResult {
  ok: boolean;
  error?: string;
}

/** Changement de mot de passe du compte connecté (ex. mot de passe temporaire). */
export async function changeOwnPasswordAction(input: {
  password: string;
  confirm: string;
  /** Mot de passe actuel — exigé pour un changement volontaire (hors mot de passe temporaire). */
  current?: string;
}): Promise<PasswordChangeResult> {
  const ctx = await getSessionContext();
  if (!ctx?.dbUser) return { ok: false, error: "Session expirée, reconnectez-vous." };

  if (!ctx.dbUser.mustChangePassword) {
    const row = await prisma.user.findUnique({ where: { id: ctx.dbUser.id }, select: { passwordHash: true } });
    if (!row || !input.current || !(await bcrypt.compare(input.current, row.passwordHash))) {
      return { ok: false, error: "Mot de passe actuel incorrect." };
    }
  }

  const password = input.password ?? "";
  if (password !== input.confirm) return { ok: false, error: "Les deux mots de passe ne correspondent pas." };

  // Politique de mots de passe de l'entreprise (PROMPT D §3).
  const policy = await getPasswordPolicy(ctx.companyId!);
  const perr = validatePassword(password, policy);
  if (perr) return { ok: false, error: perr };
  if (await isPasswordReused(ctx.dbUser.id, password, policy.historyCount)) {
    return { ok: false, error: `Ce mot de passe a déjà été utilisé (historique des ${policy.historyCount} derniers).` };
  }

  const user = ctx.dbUser;
  const hash = await bcrypt.hash(password, 10);
  await prisma.user.update({
    where: { id: user.id },
    data: { passwordHash: hash, mustChangePassword: false, passwordChangedAt: new Date() },
  });
  await recordPasswordHistory(user.id, hash, policy.historyCount);
  // Changement de mot de passe : les autres sessions sont fermées (sécurité).
  if (ctx.sessionId) {
    await prisma.userSession.updateMany({
      where: { userId: user.id, revokedAt: null, id: { not: ctx.sessionId } },
      data: { revokedAt: new Date() },
    });
  } else {
    await revokeAllUserSessions(user.id);
  }
  await logAudit({
    companyId: ctx.companyId!, userId: user.id,
    action: "update", entity: "user", entityId: user.id,
    detail: `Mot de passe modifié pour ${user.email}`,
  });
  revalidatePath("/", "layout");
  return { ok: true };
}
