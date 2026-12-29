"use server";

// Mode God : le superadministrateur entre dans une entreprise avec la session de
// son administrateur principal (tous les droits), sans connaître son mot de passe.
// Chaque entrée est tracée au journal (invisible des utilisateurs de l'entreprise).

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { COOKIE_PROFILE, COOKIE_SESSION, profileCookieValue, signSession, verifySessionPayload } from "@/lib/auth";
import { logAudit } from "@/lib/audit";
import { prisma } from "@/lib/prisma";
import { PRINCIPAL_AUDIT_ENTITY, PRINCIPAL_ROLE_NAME } from "@/lib/principal-admin";
import { createUserSession } from "@/lib/security";
import { buildSessionProfile } from "@/lib/session-profile";
import { getSuperAdminContext } from "@/lib/superadmin";

const GOD_HOURS = 2;

/**
 * `write` : modification activée à la connexion (sinon diagnostic en lecture seule).
 * `userId` : entre avec la session d'un sous-compte précis de l'entreprise (sinon l'administrateur principal).
 */
export async function enterGodModeAction(companyId: string, userId?: string, write = false): Promise<{ ok: boolean; error?: string }> {
  // Une entreprise suspendue reste accessible : seul le superadministrateur y entre.
  const ctx = await getSuperAdminContext();
  if (!ctx) return { ok: false, error: "Session superadministrateur expirée." };

  const user = await prisma.user.findFirst({
    where: userId
      ? { id: userId, companyId, isActive: true }
      : { companyId, isActive: true, role: { name: PRINCIPAL_ROLE_NAME } },
    include: {
      role: { include: { permissions: true, specialRights: true } },
      agencies: { include: { agency: true, role: { include: { permissions: true, specialRights: true } } } },
      overrides: true,
      specialRightOverrides: true,
    },
  });
  if (!user) {
    return { ok: false, error: userId ? "Compte introuvable ou désactivé." : "Créez d'abord l'administrateur principal de cette entreprise." };
  }

  const mode = write === true ? "modification activée" : "diagnostic, lecture seule";
  const h = await headers();
  const session = await createUserSession(user.id, {
    ip: h.get("x-forwarded-for")?.split(",")[0].trim() ?? null,
    userAgent: `Mode God — ${ctx.admin.email}`,
    ttlHours: GOD_HOURS,
  });
  await logAudit({
    companyId, userId: user.id, action: "login", entity: PRINCIPAL_AUDIT_ENTITY, entityId: user.id,
    detail: `Mode God ouvert par ${ctx.admin.email}${userId ? ` (compte ${user.email})` : ""} — ${mode}`,
  });

  const store = await cookies();
  const opts = { httpOnly: true, sameSite: "lax" as const, secure: process.env.NODE_ENV === "production", maxAge: GOD_HOURS * 3600, path: "/" };
  store.set(COOKIE_SESSION, signSession(user.id, session.id, true, write === true), opts);
  store.set(COOKIE_PROFILE, profileCookieValue(buildSessionProfile(user as never)), { ...opts, httpOnly: false });
  return { ok: true };
}

export async function leaveGodModeAction(): Promise<void> {
  const store = await cookies();
  const payload = verifySessionPayload(store.get(COOKIE_SESSION)?.value);
  if (payload?.god && payload.sid) {
    await prisma.userSession.updateMany({ where: { id: payload.sid, revokedAt: null }, data: { revokedAt: new Date() } });
    store.delete(COOKIE_SESSION);
    store.delete(COOKIE_PROFILE);
  }
  redirect("/superadmin");
}