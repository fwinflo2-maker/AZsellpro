"use server";

import bcrypt from "bcryptjs";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { getSessionContext } from "@/lib/session";
import { logAudit } from "@/lib/audit";
import { revokeAllUserSessions } from "@/lib/security";
import { AGENCY_DIRECTOR_ROLES } from "@/lib/direction";
import { ensureJobProfiles, isAgencyStaffRole } from "@/lib/job-profiles";
import { hiddenUser } from "@/lib/principal-admin";
import { usernameError } from "@/lib/login-id";

async function directorAgency() {
  const ctx = await getSessionContext();
  if (!ctx?.dbUser || !ctx.companyId || !AGENCY_DIRECTOR_ROLES.has(ctx.dbUser.role.name)) return null;
  const agencyId = ctx.agency?.id;
  if (!agencyId || !ctx.agencyIds.includes(agencyId)) return null;
  const agency = await prisma.agency.findFirst({ where: { id: agencyId, companyId: ctx.companyId, isActive: true } });
  return agency ? { ctx, agency } : null;
}

export async function createAgencyUserAction(input: { name: string; email: string; password: string; roleId?: string }) {
  const authorized = await directorAgency();
  if (!authorized) return { ok: false, error: "Accès réservé au directeur de l’agence active." };
  const { ctx, agency } = authorized;
  const name = input.name.trim();
  const email = input.email.trim().toLowerCase();
  if (!name) return { ok: false, error: "Le nom complet est obligatoire." };
  const invalidLogin = usernameError(email);
  if (invalidLogin) return { ok: false, error: invalidLogin };
  if (input.password.length < 12) return { ok: false, error: "Le mot de passe initial doit contenir au moins 12 caractères." };
  try {
    await ensureJobProfiles(ctx.companyId!);
    const role = input.roleId
      ? await prisma.role.findFirst({ where: { id: input.roleId, companyId: ctx.companyId! }, select: { id: true, name: true, scope: true } })
      : null;
    if (!role || !isAgencyStaffRole(role.name, role.scope)) {
      return { ok: false, error: "Choisissez un métier d’agence (caissier, commercial, gestionnaire de stock…)." };
    }
    const user = await prisma.user.create({
      data: {
        companyId: ctx.companyId!, roleId: role.id, name, email,
        passwordHash: await bcrypt.hash(input.password, 12),
        mustChangePassword: true,
        agencies: { create: { agencyId: agency.id } },
      },
      select: { id: true },
    });
    await logAudit({ companyId: ctx.companyId!, agencyId: agency.id, userId: ctx.dbUser!.id, action: "create", entity: "user", entityId: user.id, detail: `Compte agence créé pour ${email} (${role.name})` });
    revalidatePath("/direction/equipe");
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error instanceof Error && "code" in error && error.code === "P2002" ? "Ce pseudo est déjà utilisé." : "Impossible de créer le compte." };
  }
}

export async function toggleAgencyUserAction(userId: string, activate: boolean) {
  const authorized = await directorAgency();
  if (!authorized) return { ok: false, error: "Accès réservé au directeur de l’agence active." };
  const { ctx, agency } = authorized;
  if (userId === ctx.dbUser!.id) return { ok: false, error: "Vous ne pouvez pas désactiver votre propre compte." };
  const target = await prisma.user.findFirst({
    where: { id: userId, companyId: ctx.companyId!, agencies: { some: { agencyId: agency.id } }, ...hiddenUser },
    include: { role: { select: { name: true, scope: true } } },
  });
  if (!target || !isAgencyStaffRole(target.role.name, target.role.scope)) {
    return { ok: false, error: "Ce compte ne peut pas être géré depuis cette agence." };
  }
  await prisma.user.update({ where: { id: target.id }, data: { isActive: activate } });
  if (!activate) await revokeAllUserSessions(target.id);
  await logAudit({ companyId: ctx.companyId!, agencyId: agency.id, userId: ctx.dbUser!.id, action: activate ? "reactivate" : "deactivate", entity: "user", entityId: target.id, detail: `Compte ${target.email} ${activate ? "activé" : "désactivé"} par le directeur d’agence` });
  revalidatePath("/direction/equipe");
  return { ok: true };
}
