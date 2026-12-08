"use server";

import { revalidatePath } from "next/cache";
import { getSessionContext } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { logAudit } from "@/lib/audit";
import { MAX_AVATAR_CHARS, setAvatar } from "@/lib/user-avatar";
import bcrypt from "bcryptjs";
import { loginError, normalizeLogin } from "@/lib/login-id";

interface Result { ok: boolean; error?: string; message?: string }

/** Photo de profil du compte connecté (null = retirer). */
export async function saveMyAvatarAction(dataUri: string | null): Promise<Result> {
  const ctx = await getSessionContext();
  if (!ctx?.dbUser || !ctx.companyId) return { ok: false, error: "Session expirée, reconnectez-vous." };
  if (dataUri) {
    if (!/^data:image\/(jpeg|png|webp);base64,/.test(dataUri)) return { ok: false, error: "Image invalide." };
    if (dataUri.length > MAX_AVATAR_CHARS) return { ok: false, error: "Photo trop lourde." };
  }
  await setAvatar(ctx.companyId, ctx.dbUser.id, dataUri);
  await logAudit({
    companyId: ctx.companyId, userId: ctx.dbUser.id, action: "update", entity: "user", entityId: ctx.dbUser.id,
    detail: dataUri ? "Photo de profil mise à jour" : "Photo de profil retirée",
  });
  revalidatePath("/", "layout");
  return { ok: true, message: dataUri ? "Photo de profil enregistrée." : "Photo retirée." };
}

/**
 * Paramètres personnels modifiables par l'utilisateur. Le nom affiché et
 * l'email (identifiant de connexion) restent gérés par l'administrateur.
 */
export async function saveMyProfileAction(input: { phone: string }): Promise<Result> {
  const ctx = await getSessionContext();
  if (!ctx?.dbUser || !ctx.companyId) return { ok: false, error: "Session expirée, reconnectez-vous." };
  const phone = input.phone.trim();
  if (phone && !/^[+0-9 ().-]{6,25}$/.test(phone)) return { ok: false, error: "Numéro de téléphone invalide." };
  await prisma.user.update({ where: { id: ctx.dbUser.id }, data: { phone: phone || null } });
  await logAudit({
    companyId: ctx.companyId, userId: ctx.dbUser.id, action: "update", entity: "user", entityId: ctx.dbUser.id,
    detail: "Coordonnées personnelles modifiées",
  });
  revalidatePath("/mon-compte");
  return { ok: true, message: "Paramètres enregistrés." };
}

/** Administrateur de l'entreprise : nom affiché et identifiant de connexion. */
export async function saveMyIdentityAction(input: { name: string; login: string; currentPassword: string }): Promise<Result> {
  const ctx = await getSessionContext();
  if (!ctx?.dbUser || !ctx.companyId) return { ok: false, error: "Session expirée, reconnectez-vous." };
  if (!ctx.can("administration", "edit")) return { ok: false, error: "Réservé à l'administrateur de l'entreprise." };
  const name = input.name.trim();
  if (!name) return { ok: false, error: "Le nom est obligatoire." };
  const login = normalizeLogin(input.login);
  const invalid = loginError(login);
  if (invalid) return { ok: false, error: invalid };
  const user = await prisma.user.findUnique({ where: { id: ctx.dbUser.id }, select: { email: true, passwordHash: true } });
  if (!user || !(await bcrypt.compare(input.currentPassword, user.passwordHash))) return { ok: false, error: "Mot de passe actuel incorrect." };
  if (login !== user.email) {
    const taken = (await prisma.user.findUnique({ where: { email: login }, select: { id: true } }))
      ?? (await prisma.superAdmin.findUnique({ where: { email: login }, select: { id: true } }));
    if (taken && taken.id !== ctx.dbUser.id) return { ok: false, error: "Cet identifiant est déjà utilisé." };
  }
  await prisma.user.update({ where: { id: ctx.dbUser.id }, data: { name, email: login } });
  await logAudit({
    companyId: ctx.companyId, userId: ctx.dbUser.id, action: "update", entity: "user", entityId: ctx.dbUser.id,
    detail: `Nom et identifiant modifiés (${user.email} → ${login})`,
  });
  revalidatePath("/", "layout");
  return { ok: true, message: `Enregistré. Votre identifiant de connexion est « ${login} ».` };
}
