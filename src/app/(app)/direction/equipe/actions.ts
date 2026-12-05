"use server";

import bcrypt from "bcryptjs";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { getSessionContext } from "@/lib/session";
import { logAudit } from "@/lib/audit";
import { revokeAllUserSessions } from "@/lib/security";

const DIRECTOR_ROLES = new Set(["Directeur d’agence", "Directeur d'agence", "Responsable d'agence"]);

async function directorAgency() {
  const ctx = await getSessionContext();
  if (!ctx?.dbUser || !ctx.companyId || !DIRECTOR_ROLES.has(ctx.dbUser.role.name)) return null;
  const agencyId = ctx.agency?.id;
  if (!agencyId || !ctx.agencyIds.includes(agencyId)) return null;
  const agency = await prisma.agency.findFirst({ where: { id: agencyId, companyId: ctx.companyId, isActive: true } });
  return agency ? { ctx, agency } : null;
}

export async function createAgencyUserAction(input: { name: string; email: string; password: string }) {
  const authorized = await directorAgency();
  if (!authorized) return { ok: false, error: "Accès réservé au directeur de l’agence active." };
  const { ctx, agency } = authorized;
  const name = input.name.trim();
  const email = input.email.trim().toLowerCase();
  if (!name || !/^\S+@\S+\.\S+$/.test(email)) return { ok: false, error: "Nom et adresse email valides obligatoires." };
  if (input.password.length < 12) return { ok: false, error: "Le mot de passe initial doit contenir au moins 12 caractères." };
  try {
    const role = await prisma.role.findFirst({
      where: { companyId: ctx.companyId!, name: "Utilisateur d’agence", scope: "AGENCY" },
      select: { id: true },
    });
    if (!role) return { ok: false, error: "Profil Utilisateur d’agence introuvable. Réenregistrez les profils de l’entreprise." };
    const user = await prisma.user.create({
      data: {
        companyId: ctx.companyId!, roleId: role.id, name, email,
        passwordHash: await bcrypt.hash(input.password, 12),
        mustChangePassword: true,
        agencies: { create: { agencyId: agency.id } },
      },
      select: { id: true },
    });
    await logAudit({ companyId: ctx.companyId!, agencyId: agency.id, userId: ctx.dbUser!.id, action: "create", entity: "user", entityId: user.id, detail: `Compte agence créé pour ${email}` });
    revalidatePath("/direction/equipe");
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error instanceof Error && "code" in error && error.code === "P2002" ? "Cette adresse email est déjà utilisée." : "Impossible de créer le compte." };
  }
}

export async function toggleAgencyUserAction(userId: string, activate: boolean) {
  const authorized = await directorAgency();
  if (!authorized) return { ok: false, error: "Accès réservé au directeur de l’agence active." };
  const { ctx, agency } = authorized;
  if (userId === ctx.dbUser!.id) return { ok: false, error: "Vous ne pouvez pas désactiver votre propre compte." };
  const target = await prisma.user.findFirst({
    where: { id: userId, companyId: ctx.companyId!, agencies: { some: { agencyId: agency.id } } },
    include: { role: { select: { name: true, scope: true } } },
  });
  if (!target || target.role.scope !== "AGENCY" || !["Utilisateur d’agence", "Utilisateur d'agence"].includes(target.role.name)) {
    return { ok: false, error: "Ce compte ne peut pas être géré depuis cette agence." };
  }
  await prisma.user.update({ where: { id: target.id }, data: { isActive: activate } });
  if (!activate) await revokeAllUserSessions(target.id);
  await logAudit({ companyId: ctx.companyId!, agencyId: agency.id, userId: ctx.dbUser!.id, action: activate ? "reactivate" : "deactivate", entity: "user", entityId: target.id, detail: `Compte ${target.email} ${activate ? "activé" : "désactivé"} par le directeur d’agence` });
  revalidatePath("/direction/equipe");
  return { ok: true };
}
