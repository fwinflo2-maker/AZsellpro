"use server";

import { revalidatePath } from "next/cache";
import bcrypt from "bcryptjs";
import { randomBytes } from "node:crypto";
import { SUBSCRIPTION_KEY, type Subscription } from "@/lib/subscription";
import { ANNOUNCEMENT_KEY } from "@/lib/announcement";
import { getSuperAdminContext } from "@/lib/superadmin";
import { logAudit } from "@/lib/audit";
import { prisma } from "@/lib/prisma";
import { loginError, normalizeLogin, usernameError } from "@/lib/login-id";
import { setPlatformSettings, type PlatformSettings } from "@/lib/platform-settings";
import { deleteRestorePoints } from "@/lib/restore-points";
import { createPrincipalAdmin, promoteToPrincipal, PRINCIPAL_AUDIT_ENTITY, PRINCIPAL_ROLE_NAME } from "@/lib/principal-admin";

export interface SuperadminResult {
  ok: boolean;
  error?: string;
}

async function requireSuperAdmin() {
  const ctx = await getSuperAdminContext();
  if (!ctx) return { ctx: null, error: "Session superadmin expirée." };
  return { ctx, error: null };
}

export async function toggleCompanyAction(id: string, activate: boolean): Promise<SuperadminResult> {
  const { ctx, error } = await requireSuperAdmin();
  if (!ctx) return { ok: false, error };
  try {
    const company = await prisma.company.findUnique({ where: { id } });
    if (!company) return { ok: false, error: "Entreprise introuvable." };
    await prisma.company.update({
      where: { id },
      data: {
        isActive: activate,
        // Une activation régularise aussi les anciens statuts d'inscription.
        ...(activate ? { onboardingStatus: "APPROVED" } : {}),
      },
    });
    await logAudit({
      companyId: company.id,
      action: activate ? "reactivate" : "deactivate",
      entity: "company",
      entityId: company.id,
      detail: `Entreprise « ${company.name} » ${activate ? "réactivée" : "désactivée"} par ${ctx.admin.email}`,
    });
    revalidatePath("/superadmin");
    revalidatePath(`/superadmin/entreprises/${company.id}`);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}

export async function saveAgencyAction(
  companyId: string,
  input: { name: string; code: string; type: "AGENCE" | "DEPOT" | "POINT_OF_SALE"; address?: string; phone?: string },
): Promise<SuperadminResult> {
  const { ctx, error } = await requireSuperAdmin();
  if (!ctx) return { ok: false, error };
  const name = input.name.trim();
  const code = input.code.trim().toUpperCase();
  if (!name || !code) return { ok: false, error: "Nom et code requis." };
  try {
    const company = await prisma.company.findUnique({ where: { id: companyId } });
    if (!company) return { ok: false, error: "Entreprise introuvable." };
    const existing = await prisma.agency.findUnique({ where: { companyId_code: { companyId, code } } });
    if (existing) return { ok: false, error: "Ce code agence existe déjà pour cette entreprise." };
    const agency = await prisma.agency.create({
      data: {
        companyId,
        name,
        code,
        type: input.type,
        address: input.address?.trim() || null,
        phone: input.phone?.trim() || null,
      },
    });
    if (input.type !== "DEPOT") {
      await prisma.cashRegister.create({
        data: { agencyId: agency.id, code: "CA-01", name: `Caisse ${agency.code}` },
      });
    }
    await logAudit({
      companyId,
      agencyId: agency.id,
      action: "create",
      entity: "agency",
      entityId: agency.id,
      detail: `Agence ${agency.code} « ${agency.name} » créée par ${ctx.admin.email}`,
    });
    revalidatePath(`/superadmin/entreprises/${companyId}`);
    revalidatePath("/superadmin");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}

export async function toggleAgencyAction(companyId: string, agencyId: string, activate: boolean): Promise<SuperadminResult> {
  const { ctx, error } = await requireSuperAdmin();
  if (!ctx) return { ok: false, error };
  try {
    const agency = await prisma.agency.findFirst({ where: { id: agencyId, companyId } });
    if (!agency) return { ok: false, error: "Agence introuvable." };
    await prisma.agency.update({ where: { id: agency.id }, data: { isActive: activate } });
    await logAudit({
      companyId,
      agencyId: agency.id,
      action: activate ? "reactivate" : "deactivate",
      entity: "agency",
      entityId: agency.id,
      detail: `Agence ${agency.code} ${activate ? "réactivée" : "désactivée"} par ${ctx.admin.email}`,
    });
    revalidatePath(`/superadmin/entreprises/${companyId}`);
    revalidatePath("/superadmin");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}

// ─── Modification & suppression (entreprises, agences, comptes) ─────────────

export async function updateCompanyAction(
  id: string,
  input: { name: string; legalForm?: string; taxId?: string; rccm?: string; address?: string; phone?: string; email?: string; currency?: string },
): Promise<SuperadminResult> {
  const { ctx, error } = await requireSuperAdmin();
  if (!ctx) return { ok: false, error };
  const name = input.name.trim();
  if (!name) return { ok: false, error: "Le nom est obligatoire." };
  try {
    const company = await prisma.company.findUnique({ where: { id } });
    if (!company) return { ok: false, error: "Entreprise introuvable." };
    // Seuls les champs fournis sont modifiés (undefined = inchangé,
    // "" = effacé) — évite d'écraser des données non éditées dans le formulaire.
    await prisma.company.update({
      where: { id },
      data: {
        name,
        ...(input.legalForm !== undefined ? { legalForm: input.legalForm.trim() || null } : {}),
        ...(input.taxId !== undefined ? { taxId: input.taxId.trim() || null } : {}),
        ...(input.rccm !== undefined ? { rccm: input.rccm.trim() || null } : {}),
        ...(input.address !== undefined ? { address: input.address.trim() || null } : {}),
        ...(input.phone !== undefined ? { phone: input.phone.trim() || null } : {}),
        ...(input.email !== undefined ? { email: input.email.trim() || null } : {}),
        ...(input.currency !== undefined && input.currency.trim() ? { currency: input.currency.trim().toUpperCase() } : {}),
      },
    });
    await logAudit({
      companyId: company.id, action: "update", entity: "company", entityId: company.id,
      detail: `Entreprise « ${company.name} » modifiée par ${ctx.admin.email}`,
    });
    revalidatePath("/superadmin");
    revalidatePath(`/superadmin/entreprises/${company.id}`);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}

export async function deleteCompanyAction(id: string): Promise<SuperadminResult> {
  const { ctx, error } = await requireSuperAdmin();
  if (!ctx) return { ok: false, error };
  try {
    const company = await prisma.company.findUnique({
      where: { id },
      include: { _count: { select: { users: true, agencies: true } } },
    });
    if (!company) return { ok: false, error: "Entreprise introuvable." };

    // Les tables créées au démarrage doivent exister avant d'y supprimer.
    await (await import("@/lib/sales-reps")).ensureSalesRepTables();

    await prisma.$transaction(
      async (tx) => {
        // 1. Détacher les relations auto-référencées avant suppression
        await tx.agency.updateMany({ where: { companyId: id }, data: { parentId: null, managerId: null } });
        await tx.account.updateMany({ where: { companyId: id }, data: { parentId: null } });
        await tx.salesDocument.updateMany({ where: { companyId: id }, data: { parentId: null } });

        // 2. Approbations, délégations, alertes & notifications
        await tx.approvalDecision.deleteMany({ where: { request: { companyId: id } } });
        await tx.approvalRequest.deleteMany({ where: { companyId: id } });
        await tx.approvalStep.deleteMany({ where: { flow: { companyId: id } } });
        await tx.approvalFlow.deleteMany({ where: { companyId: id } });
        await tx.approvalRule.deleteMany({ where: { companyId: id } });
        await tx.delegation.deleteMany({ where: { companyId: id } });
        await tx.alertRule.deleteMany({ where: { companyId: id } });
        await tx.notification.deleteMany({ where: { companyId: id } });

        // 3. Immobilisations & stocks
        await tx.fixedAssetDepreciation.deleteMany({ where: { asset: { companyId: id } } });
        await tx.fixedAsset.deleteMany({ where: { companyId: id } });
        await tx.stockInventoryLine.deleteMany({ where: { inventory: { companyId: id } } });
        await tx.stockInventory.deleteMany({ where: { companyId: id } });
        await tx.stockTransferLine.deleteMany({ where: { transfer: { companyId: id } } });
        await tx.stockTransfer.deleteMany({ where: { companyId: id } });
        await tx.stockMovement.deleteMany({ where: { companyId: id } });
        await tx.stockLevel.deleteMany({ where: { agency: { companyId: id } } });

        // 4. Ventes & achats
        await tx.customerPayment.deleteMany({ where: { companyId: id } });
        await tx.documentLine.deleteMany({ where: { document: { companyId: id } } });
        await tx.salesDocument.deleteMany({ where: { companyId: id } });
        await tx.supplierPayment.deleteMany({ where: { companyId: id } });
        await tx.supplierInvoice.deleteMany({ where: { companyId: id } });
        await tx.purchaseOrderLine.deleteMany({ where: { order: { companyId: id } } });
        await tx.purchaseOrder.deleteMany({ where: { companyId: id } });

        // 5. Trésorerie (caisses & banques)
        await tx.cashMovement.deleteMany({ where: { session: { register: { agency: { companyId: id } } } } });
        await tx.cashSession.deleteMany({ where: { register: { agency: { companyId: id } } } });
        await tx.cashRegister.deleteMany({ where: { agency: { companyId: id } } });
        await tx.bankTransaction.deleteMany({ where: { account: { companyId: id } } });
        await tx.bankAccount.deleteMany({ where: { companyId: id } });

        // 6. Comptabilité, révision & DSF
        await tx.journalEntryLine.deleteMany({ where: { entry: { companyId: id } } });
        await tx.journalEntry.deleteMany({ where: { companyId: id } });
        await tx.entryValidationBatch.deleteMany({ where: { companyId: id } });
        await tx.dsfValidation.deleteMany({ where: { companyId: id } });
        await tx.dsfStatement.deleteMany({ where: { companyId: id } });
        await tx.dsfNote.deleteMany({ where: { companyId: id } });
        await tx.dsfMappingRule.deleteMany({ where: { companyId: id } });
        await tx.dsfTemplate.deleteMany({ where: { companyId: id } });
        await tx.revisionFinding.deleteMany({ where: { companyId: id } });
        await tx.revisionRun.deleteMany({ where: { companyId: id } });
        await tx.budgetLine.deleteMany({ where: { companyId: id } });
        await tx.periodClose.deleteMany({ where: { companyId: id } });

        // 7. Référentiels & paramétrage
        await tx.item.deleteMany({ where: { companyId: id } });
        await tx.itemCategory.deleteMany({ where: { companyId: id } });
        await tx.unit.deleteMany({ where: { companyId: id } });
        await tx.customer.deleteMany({ where: { companyId: id } });
        await tx.supplier.deleteMany({ where: { companyId: id } });
        await tx.documentSequence.deleteMany({ where: { companyId: id } });
        await tx.documentTemplate.deleteMany({ where: { companyId: id } });
        await tx.taxRate.deleteMany({ where: { companyId: id } });
        await tx.currency.deleteMany({ where: { companyId: id } });
        await tx.companySetting.deleteMany({ where: { companyId: id } });
        await tx.backupRun.deleteMany({ where: { companyId: id } });
        await tx.dataImport.deleteMany({ where: { companyId: id } });
        await tx.fiscalYear.deleteMany({ where: { companyId: id } });
        await tx.journal.deleteMany({ where: { companyId: id } });
        await tx.account.deleteMany({ where: { companyId: id } });

        // 8. Utilisateurs, rôles, agences, journaux d'audit & société
        await tx.syncOperation.deleteMany({ where: { companyId: id } });
        await tx.numberRange.deleteMany({ where: { companyId: id } });
        await tx.device.deleteMany({ where: { companyId: id } });
        await tx.userAgency.deleteMany({ where: { user: { companyId: id } } });
        await tx.userPermissionOverride.deleteMany({ where: { user: { companyId: id } } });
        await tx.specialRightOverride.deleteMany({ where: { user: { companyId: id } } });
        await tx.userSession.deleteMany({ where: { user: { companyId: id } } });
        await tx.passwordHistory.deleteMany({ where: { user: { companyId: id } } });
        await tx.user.deleteMany({ where: { companyId: id } });
        await tx.rolePermission.deleteMany({ where: { role: { companyId: id } } });
        await tx.specialRight.deleteMany({ where: { role: { companyId: id } } });
        await tx.role.deleteMany({ where: { companyId: id } });
        await tx.agency.deleteMany({ where: { companyId: id } });
        await tx.auditLog.deleteMany({ where: { companyId: id } });
        await tx.chatRoom.deleteMany({ where: { companyId: id } });
        await tx.$executeRaw`DELETE t FROM sales_rep_targets t JOIN sales_reps r ON r.id = t.rep_id WHERE r.company_id = ${id}`;
        await tx.$executeRaw`DELETE FROM sales_rep_product_targets WHERE company_id = ${id}`;
        await tx.$executeRaw`DELETE FROM sales_rep_documents WHERE company_id = ${id}`;
        await tx.$executeRaw`DELETE FROM sales_rep_customers WHERE company_id = ${id}`;
        await tx.$executeRaw`DELETE FROM sales_reps WHERE company_id = ${id}`;
        await tx.$executeRaw`DELETE FROM counter_buyer_documents WHERE company_id = ${id}`;
        await tx.$executeRaw`DELETE FROM counter_buyers WHERE company_id = ${id}`;
        await tx.company.delete({ where: { id } });
      },
      { timeout: 120000 },
    );

    await deleteRestorePoints(id);
    revalidatePath("/superadmin");
    revalidatePath("/superadmin/activite");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur lors de la suppression de l'entreprise." };
  }
}

export async function updateAgencyAction(
  companyId: string,
  agencyId: string,
  input: { name: string; code: string; type: "AGENCE" | "DEPOT" | "POINT_OF_SALE"; address?: string; phone?: string },
): Promise<SuperadminResult> {
  const { ctx, error } = await requireSuperAdmin();
  if (!ctx) return { ok: false, error };
  const name = input.name.trim();
  const code = input.code.trim().toUpperCase();
  if (!name || !code) return { ok: false, error: "Nom et code requis." };
  try {
    const agency = await prisma.agency.findFirst({ where: { id: agencyId, companyId } });
    if (!agency) return { ok: false, error: "Agence introuvable." };
    const clash = await prisma.agency.findUnique({ where: { companyId_code: { companyId, code } } });
    if (clash && clash.id !== agencyId) return { ok: false, error: "Ce code agence existe déjà pour cette entreprise." };
    await prisma.agency.update({
      where: { id: agencyId },
      data: { name, code, type: input.type, address: input.address?.trim() || null, phone: input.phone?.trim() || null },
    });
    await logAudit({
      companyId, agencyId, action: "update", entity: "agency", entityId: agencyId,
      detail: `Agence ${agency.code} modifiée → ${code} « ${name} » par ${ctx.admin.email}`,
    });
    revalidatePath(`/superadmin/entreprises/${companyId}`);
    revalidatePath("/superadmin");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}

export async function deleteAgencyAction(companyId: string, agencyId: string): Promise<SuperadminResult> {
  const { ctx, error } = await requireSuperAdmin();
  if (!ctx) return { ok: false, error };
  try {
    const agency = await prisma.agency.findFirst({
      where: { id: agencyId, companyId },
      include: {
        _count: {
          select: {
            userAgencies: true, documents: true, stockLevels: true,
            cashRegisters: true, bankAccounts: true, inventories: true,
            stockTransfersFrom: true, stockTransfersTo: true, children: true, budgetLines: true,
          },
        },
      },
    });
    if (!agency) return { ok: false, error: "Agence introuvable." };
    const used = Object.values(agency._count).reduce((a, b) => a + b, 0);
    if (used > 0) {
      return { ok: false, error: `Suppression impossible : l'agence contient des données (${used} rattachement(s)). Désactivez-la plutôt que la supprimer.` };
    }
    await prisma.agency.delete({ where: { id: agencyId } });
    await logAudit({
      companyId, agencyId, action: "delete", entity: "agency", entityId: agencyId,
      detail: `Agence ${agency.code} « ${agency.name} » supprimée par ${ctx.admin.email}`,
    });
    revalidatePath(`/superadmin/entreprises/${companyId}`);
    revalidatePath("/superadmin");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}

// ─── Comptes utilisateurs des entreprises (sous-comptes) ────────────────────

export async function updateCompanyUserAction(
  companyId: string,
  userId: string,
  input: { name: string; email: string; roleId: string; isActive: boolean; agencyIds: string[] },
): Promise<SuperadminResult> {
  const { ctx, error } = await requireSuperAdmin();
  if (!ctx) return { ok: false, error };
  const name = input.name.trim();
  const email = input.email.trim().toLowerCase();
  if (!name) return { ok: false, error: "Le nom est obligatoire." };
  if (loginError(email)) return { ok: false, error: loginError(email)! };
  try {
    const user = await prisma.user.findFirst({ where: { id: userId, companyId } });
    if (!user) return { ok: false, error: "Utilisateur introuvable." };
    const role = await prisma.role.findFirst({
      where: { id: input.roleId, OR: [{ companyId }, { companyId: null }] },
    });
    if (!role) return { ok: false, error: "Profil introuvable pour cette entreprise." };
    const agencies = await prisma.agency.findMany({
      where: { id: { in: input.agencyIds }, companyId }, select: { id: true },
    });
    if (agencies.length !== new Set(input.agencyIds).size) {
      return { ok: false, error: "Une ou plusieurs agences sont invalides pour cette entreprise." };
    }
    const taken = await prisma.user.findUnique({ where: { email }, select: { id: true } });
    if (taken && taken.id !== userId) return { ok: false, error: "Cet email est déjà utilisé." };

    await prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: userId },
        data: { name, email, roleId: role.id, isActive: input.isActive },
      });
      await tx.userAgency.deleteMany({ where: { userId } });
      if (agencies.length > 0) {
        await tx.userAgency.createMany({
          data: agencies.map((a) => ({ userId, agencyId: a.id })),
        });
      }
      // Désactivation → fermeture des sessions actives.
      if (!input.isActive) {
        await tx.userSession.updateMany({
          where: { userId, revokedAt: null }, data: { revokedAt: new Date() },
        });
      }
    });
    await logAudit({
      companyId, userId: user.id, action: "update", entity: "user", entityId: userId,
      detail: `Compte ${user.email} modifié par ${ctx.admin.email} (nom, profil, agences, statut)`,
    });
    revalidatePath(`/superadmin/entreprises/${companyId}`);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}

export async function deleteCompanyUserAction(companyId: string, userId: string): Promise<SuperadminResult> {
  const { ctx, error } = await requireSuperAdmin();
  if (!ctx) return { ok: false, error };
  try {
    const user = await prisma.user.findFirst({ where: { id: userId, companyId }, include: { role: { select: { name: true } } } });
    if (!user) return { ok: false, error: "Utilisateur introuvable." };
    // Traçabilité : un compte ayant produit des documents ou gérant des
    // agences ne peut pas être effacé — désactivation uniquement.
    const [docs, managed] = await Promise.all([
      prisma.salesDocument.count({ where: { createdById: userId } }),
      prisma.agency.count({ where: { managerId: userId } }),
    ]);
    if (docs > 0 || managed > 0) {
      return { ok: false, error: `Ce compte a produit des données (${docs} document(s), ${managed} agence(s) gérée(s)) — désactivez-le pour conserver la traçabilité.` };
    }
    await prisma.user.delete({ where: { id: userId } });
    await logAudit({
      companyId, action: "delete", entity: user.role.name === PRINCIPAL_ROLE_NAME ? PRINCIPAL_AUDIT_ENTITY : "user", entityId: userId,
      detail: `Compte utilisateur ${user.email} supprimé par ${ctx.admin.email}`,
    });
    revalidatePath(`/superadmin/entreprises/${companyId}`);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}

async function applyUserPasswordReset(
  companyId: string,
  user: { id: string; email: string },
  password: string,
  detail: string,
) {
  await prisma.user.update({
    where: { id: user.id },
    data: {
      passwordHash: await bcrypt.hash(password, 10),
      mustChangePassword: true,
      passwordChangedAt: new Date(),
    },
  });
  await prisma.userSession.updateMany({
    where: { userId: user.id, revokedAt: null }, data: { revokedAt: new Date() },
  });
  await logAudit({
    companyId, userId: user.id, action: "update", entity: "user", entityId: user.id, detail,
  });
}

export async function resetCompanyUserPasswordAction(
  companyId: string, userId: string, password: string,
): Promise<SuperadminResult> {
  const { ctx, error } = await requireSuperAdmin();
  if (!ctx) return { ok: false, error };
  if (!password || password.length < 8) return { ok: false, error: "Mot de passe : 8 caractères minimum." };
  try {
    const user = await prisma.user.findFirst({ where: { id: userId, companyId } });
    if (!user) return { ok: false, error: "Utilisateur introuvable." };
    await applyUserPasswordReset(
      companyId, user, password,
      `Mot de passe de ${user.email} réinitialisé par ${ctx.admin.email}`,
    );
    revalidatePath(`/superadmin/entreprises/${companyId}`);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}

/** Réinitialise le mot de passe du compte administrateur de l'entreprise —
 *  le premier utilisateur créé lors de l'onboarding (coordinateur). */
export async function resetCompanyAdminPasswordAction(
  companyId: string, password: string,
): Promise<SuperadminResult> {
  const { ctx, error } = await requireSuperAdmin();
  if (!ctx) return { ok: false, error };
  if (!password || password.length < 8) return { ok: false, error: "Mot de passe : 8 caractères minimum." };
  try {
    const admin = await prisma.user.findFirst({
      where: { companyId },
      orderBy: { createdAt: "asc" },
      select: { id: true, email: true },
    });
    if (!admin) return { ok: false, error: "Aucun compte administrateur trouvé pour cette entreprise." };
    await applyUserPasswordReset(
      companyId, admin, password,
      `Mot de passe du compte administrateur ${admin.email} réinitialisé par ${ctx.admin.email}`,
    );
    revalidatePath(`/superadmin/entreprises/${companyId}`);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}

export async function updateSuperAdminAction(id: string, input: { name: string; email: string }): Promise<SuperadminResult> {
  const { ctx, error } = await requireSuperAdmin();
  if (!ctx) return { ok: false, error };
  if (id === ctx.admin.id) return { ok: false, error: "Vous ne pouvez pas modifier votre propre compte ici — utilisez les paramètres de session." };
  const name = input.name.trim();
  const email = input.email.trim().toLowerCase();
  if (!name) return { ok: false, error: "Le nom est obligatoire." };
  if (loginError(email)) return { ok: false, error: loginError(email)! };
  try {
    const taken = await prisma.superAdmin.findUnique({ where: { email }, select: { id: true } });
    if (taken && taken.id !== id) return { ok: false, error: "Cet email est déjà utilisé par un autre compte superadmin." };
    await prisma.superAdmin.update({ where: { id }, data: { name, email } });
    revalidatePath("/superadmin/parametres");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}

export async function deleteSuperAdminAction(id: string): Promise<SuperadminResult> {
  const { ctx, error } = await requireSuperAdmin();
  if (!ctx) return { ok: false, error };
  if (id === ctx.admin.id) return { ok: false, error: "Vous ne pouvez pas supprimer votre propre compte." };
  try {
    const target = await prisma.superAdmin.findUnique({ where: { id } });
    if (!target) return { ok: false, error: "Compte introuvable." };
    await prisma.superAdmin.delete({ where: { id } });
    revalidatePath("/superadmin/parametres");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}

// ─── Paramètres plateforme ──────────────────────────────────────────────────

export async function savePlatformSettingsAction(input: Partial<PlatformSettings>): Promise<SuperadminResult> {
  const { ctx, error } = await requireSuperAdmin();
  if (!ctx) return { ok: false, error };
  try {
    await setPlatformSettings(input, ctx.admin.email);
    revalidatePath("/superadmin/parametres");
    revalidatePath("/connexion");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}

// ─── Comptes superadmin ──────────────────────────────────────────────────────

export async function createSuperAdminAction(input: { name: string; email: string; password: string }): Promise<SuperadminResult> {
  const { ctx, error } = await requireSuperAdmin();
  if (!ctx) return { ok: false, error };
  const name = input.name.trim();
  const email = input.email.trim().toLowerCase();
  if (!name) return { ok: false, error: "Le nom est obligatoire." };
  if (loginError(email)) return { ok: false, error: loginError(email)! };
  if (!input.password || input.password.length < 8) return { ok: false, error: "Mot de passe : 8 caractères minimum." };
  try {
    const existing = await prisma.superAdmin.findUnique({ where: { email }, select: { id: true } });
    if (existing) return { ok: false, error: "Un compte superadmin existe déjà avec cet email." };
    await prisma.superAdmin.create({
      data: { name, email, passwordHash: await bcrypt.hash(input.password, 10), isActive: true },
    });
    revalidatePath("/superadmin/parametres");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}

export async function toggleSuperAdminAction(id: string, activate: boolean): Promise<SuperadminResult> {
  const { ctx, error } = await requireSuperAdmin();
  if (!ctx) return { ok: false, error };
  if (id === ctx.admin.id) return { ok: false, error: "Vous ne pouvez pas modifier votre propre compte." };
  try {
    const target = await prisma.superAdmin.findUnique({ where: { id } });
    if (!target) return { ok: false, error: "Compte introuvable." };
    await prisma.superAdmin.update({ where: { id }, data: { isActive: activate } });
    if (!activate) {
      await prisma.superAdminSession.updateMany({
        where: { superAdminId: id, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    }
    revalidatePath("/superadmin/parametres");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}

export async function changeSuperAdminPasswordAction(currentPassword: string, newPassword: string): Promise<SuperadminResult> {
  const { ctx, error } = await requireSuperAdmin();
  if (!ctx) return { ok: false, error };
  if (!newPassword || newPassword.length < 8) return { ok: false, error: "Nouveau mot de passe : 8 caractères minimum." };
  try {
    const admin = await prisma.superAdmin.findUnique({ where: { id: ctx.admin.id } });
    if (!admin || !(await bcrypt.compare(currentPassword, admin.passwordHash))) {
      return { ok: false, error: "Mot de passe actuel incorrect." };
    }
    await prisma.superAdmin.update({
      where: { id: admin.id },
      data: { passwordHash: await bcrypt.hash(newPassword, 10), passwordChangedAt: new Date() },
    });
    // Révoque les autres sessions, on conserve la session courante.
    await prisma.superAdminSession.updateMany({
      where: { superAdminId: admin.id, revokedAt: null, id: { not: ctx.sessionId } },
      data: { revokedAt: new Date() },
    });
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}

export async function changeSuperAdminEmailAction(currentPassword: string, newEmail: string): Promise<SuperadminResult> {
  const { ctx, error } = await requireSuperAdmin();
  if (!ctx) return { ok: false, error };
  const email = newEmail.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { ok: false, error: "Adresse email invalide." };
  if (email === ctx.admin.email) return { ok: false, error: "Cet email est déjà votre identifiant de connexion." };
  try {
    const admin = await prisma.superAdmin.findUnique({ where: { id: ctx.admin.id } });
    if (!admin || !(await bcrypt.compare(currentPassword, admin.passwordHash))) {
      return { ok: false, error: "Mot de passe actuel incorrect." };
    }
    const taken = await prisma.superAdmin.findUnique({ where: { email }, select: { id: true } });
    if (taken) return { ok: false, error: "Cet email est déjà utilisé par un autre compte superadmin." };
    await prisma.superAdmin.update({ where: { id: admin.id }, data: { email } });
    revalidatePath("/superadmin/parametres");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}

// ─── Sessions superadmin ─────────────────────────────────────────────────────

export async function revokeSuperAdminSessionAction(sessionId: string): Promise<SuperadminResult> {
  const { ctx, error } = await requireSuperAdmin();
  if (!ctx) return { ok: false, error };
  try {
    await prisma.superAdminSession.updateMany({
      where: { id: sessionId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    revalidatePath("/superadmin/parametres");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}

export async function revokeOtherSuperAdminSessionsAction(): Promise<SuperadminResult> {
  const { ctx, error } = await requireSuperAdmin();
  if (!ctx) return { ok: false, error };
  try {
    await prisma.superAdminSession.updateMany({
      where: { superAdminId: ctx.admin.id, revokedAt: null, id: { not: ctx.sessionId } },
      data: { revokedAt: new Date() },
    });
    revalidatePath("/superadmin/parametres");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}

/**
 * Ouverture d'un compte entreprise (seul moyen d'ouvrir un espace) : le nom de
 * l'administrateur suffit. Il choisit son mot de passe puis renseigne son
 * entreprise à la première connexion.
 */
export async function createCompanyAction(input: { adminName: string; adminLogin?: string }): Promise<SuperadminResult & { password?: string; login?: string }> {
  const { ctx, error } = await requireSuperAdmin();
  if (!ctx) return { ok: false, error };
  const adminName = input.adminName.trim();
  if (!adminName) return { ok: false, error: "Le nom de l'administrateur est obligatoire." };

  // Identifiant : celui saisi, sinon le nom (suffixé s'il est déjà pris).
  const wanted = normalizeLogin(input.adminLogin?.trim() || adminName);
  const invalid = usernameError(wanted);
  if (invalid) return { ok: false, error: invalid };
  const taken = async (v: string) =>
    Boolean((await prisma.user.findUnique({ where: { email: v }, select: { id: true } })) ?? (await prisma.superAdmin.findUnique({ where: { email: v }, select: { id: true } })));
  let login = wanted;
  if (await taken(login)) {
    if (input.adminLogin?.trim()) return { ok: false, error: "Cet identifiant est déjà utilisé." };
    for (let i = 2; await taken(login); i++) login = `${wanted} ${i}`;
  }

  const { provisionCompany } = await import("@/lib/onboarding");
  const { SETUP_KEY } = await import("@/lib/company-setup");
  const { randomBytes } = await import("node:crypto");
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
  const password = Array.from(randomBytes(14), (b) => alphabet[b % alphabet.length]).join("") + "#7";
  const companyName = `Entreprise de ${adminName}`;
  try {
    const adminPasswordHash = await bcrypt.hash(password, 10);
    const res = await provisionCompany({ companyName, adminName, adminEmail: login, adminPasswordHash, createdBySuperadmin: true });
    // Le premier administrateur est l'administrateur principal ; il créera le second (directeur général).
    await promoteToPrincipal(res.companyId, res.userId);
    await prisma.companySetting.create({ data: { companyId: res.companyId, key: SETUP_KEY, value: true } });
    await logAudit({
      companyId: res.companyId, action: "create", entity: "company", entityId: res.companyId,
      detail: `Compte entreprise ouvert par ${ctx.admin.email} — administrateur ${login}`,
    });
    revalidatePath("/superadmin");
    return { ok: true, password, login };
  } catch (e) {
    console.error("[SUPERADMIN creation]", e);
    return { ok: false, error: "Création impossible. Réessayez." };
  }
}

/** Ouvre l'administrateur principal (invisible dans l'entreprise) ; mot de passe affiché une seule fois. */
export async function createPrincipalAdminAction(companyId: string, adminLogin: string): Promise<SuperadminResult & { password?: string; login?: string }> {
  const { ctx, error } = await requireSuperAdmin();
  if (!ctx) return { ok: false, error };
  const login = adminLogin.trim().toLowerCase();
  if (usernameError(login)) return { ok: false, error: usernameError(login)! };
  const password = `Az-${randomBytes(9).toString("base64url")}7`;
  try {
    const userId = await createPrincipalAdmin(companyId, login, await bcrypt.hash(password, 10));
    await logAudit({
      companyId, userId, action: "create", entity: PRINCIPAL_AUDIT_ENTITY, entityId: userId,
      detail: `Administrateur principal ouvert par ${ctx.admin.email}`,
    });
    revalidatePath(`/superadmin/entreprises/${companyId}`);
    return { ok: true, password, login };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}

/** Génère un mot de passe provisoire pour l'administrateur, affiché une seule fois. */
export async function regenerateAdminPasswordAction(
  companyId: string,
): Promise<SuperadminResult & { password?: string; login?: string }> {
  const password = `Az-${randomBytes(6).toString("base64url")}7`;
  const res = await resetCompanyAdminPasswordAction(companyId, password);
  if (!res.ok) return res;
  const admin = await prisma.user.findFirst({ where: { companyId }, orderBy: { createdAt: "asc" }, select: { email: true } });
  revalidatePath("/superadmin");
  return { ok: true, password, login: admin?.email };
}

export async function saveSubscriptionAction(companyId: string, input: Subscription): Promise<SuperadminResult> {
  const { ctx, error } = await requireSuperAdmin();
  if (!ctx) return { ok: false, error };
  const plan = input.plan.trim().slice(0, 40);
  const expiresAt = input.expiresAt.trim();
  const note = input.note.trim().slice(0, 500);
  if (expiresAt && !/^\d{4}-\d{2}-\d{2}$/.test(expiresAt)) return { ok: false, error: "Date d'échéance invalide." };
  try {
    const company = await prisma.company.findUnique({ where: { id: companyId }, select: { id: true, name: true } });
    if (!company) return { ok: false, error: "Entreprise introuvable." };
    await prisma.companySetting.deleteMany({ where: { companyId, key: SUBSCRIPTION_KEY } });
    if (plan || expiresAt || note) {
      await prisma.companySetting.create({ data: { companyId, key: SUBSCRIPTION_KEY, value: { plan, expiresAt, note } } });
    }
    await logAudit({
      companyId, action: "update", entity: "subscription", entityId: companyId,
      detail: `Abonnement de « ${company.name} » : ${plan || "—"}, échéance ${expiresAt || "aucune"} (par ${ctx.admin.email})`,
    });
    revalidatePath("/superadmin");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}

export async function saveAnnouncementAction(input: { text: string; level: "info" | "warning" }): Promise<SuperadminResult> {
  const { ctx, error } = await requireSuperAdmin();
  if (!ctx) return { ok: false, error };
  const value = { text: input.text.trim().slice(0, 300), level: input.level === "warning" ? "warning" : "info" };
  try {
    await prisma.platformSetting.upsert({
      where: { key: ANNOUNCEMENT_KEY },
      create: { key: ANNOUNCEMENT_KEY, value, updatedBy: ctx.admin.id },
      update: { value, updatedBy: ctx.admin.id },
    });
    revalidatePath("/superadmin");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}
