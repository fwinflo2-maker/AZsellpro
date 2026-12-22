// Réinitialisation des données d'une entreprise (fenêtre /administration/donnees).
//
// Deux niveaux, toujours précédés d'une sauvegarde complète (lib/backups.ts) :
// - "operations" : efface toutes les opérations (ventes, achats, caisse, banque,
//   écritures, stocks, inventaires, transferts, immobilisations) et remet la
//   numérotation à 1. Les fiches (articles, clients, fournisseurs, vendeuses,
//   comptes bancaires) et le paramétrage sont conservés.
// - "all" : efface en plus les fiches. Restent l'entreprise, les agences, les
//   utilisateurs et profils, les caisses, le plan comptable, les journaux, les
//   taxes, les exercices et le paramétrage.
// Le journal d'audit n'est jamais effacé.

import bcrypt from "bcryptjs";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { logAudit } from "@/lib/audit";
import { runBackup } from "@/lib/backups";
import { ensureSalesRepTables } from "@/lib/sales-reps";
import { COUNTER_CUSTOMER_CODE } from "@/lib/sales";
import { DIRECTOR_ROLE_NAMES } from "@/lib/job-profiles";
import type { SessionContext } from "@/lib/session";

export type ResetMode = "operations" | "all";

export const RESET_CONFIRM: Record<ResetMode, string> = {
  operations: "REINITIALISER",
  all: "SUPPRIMER TOUT",
};

/** Clés company_settings liées aux opérations. */
const OPERATION_SETTING_PREFIXES = ["sfec.doc.", "cash.transfer.", "bank.payment.", "bank.check_deposit.", "bank.check.", "relance.customer."];
/** Clés company_settings liées aux fiches tiers. */
const RECORD_SETTING_PREFIXES = ["aux.customer.", "aux.supplier.", "customer.fiscal.", "portal.customer.", "portal.login."];

/** Seul l'administrateur de l'entreprise (direction générale) peut effacer les données. */
export function canResetData(ctx: SessionContext): boolean {
  return (
    !!ctx.companyId &&
    ctx.profile.scope !== "agency" &&
    // Réservé à l'administrateur principal dès que l'entreprise en a un.
    ctx.canManageAgencies &&
    ctx.can("administration", "edit") &&
    !!ctx.dbUser &&
    DIRECTOR_ROLE_NAMES.includes(ctx.dbUser.role.name)
  );
}

export async function checkPassword(ctx: SessionContext, password: string): Promise<boolean> {
  if (!ctx.dbUser) return false;
  // Mode God : c'est le superadministrateur qui confirme, avec son propre mot de passe.
  if (ctx.godMode) {
    const { getSuperAdminContext } = await import("@/lib/superadmin");
    const sa = await getSuperAdminContext();
    return !!sa && (await bcrypt.compare(password ?? "", sa.admin.passwordHash));
  }
  const user = await prisma.user.findUnique({ where: { id: ctx.dbUser.id }, select: { passwordHash: true } });
  return !!user && (await bcrypt.compare(password ?? "", user.passwordHash));
}

/** Nombre d'enregistrements concernés, affiché avant confirmation. */
export async function dataCounts(companyId: string) {
  const [documents, purchases, payments, entries, movements, cashSessions, items, customers, suppliers, bankAccounts] = await Promise.all([
    prisma.salesDocument.count({ where: { companyId } }),
    prisma.purchaseOrder.count({ where: { companyId } }).then(async (n) => n + (await prisma.supplierInvoice.count({ where: { companyId } }))),
    prisma.customerPayment.count({ where: { companyId } }).then(async (n) => n + (await prisma.supplierPayment.count({ where: { companyId } }))),
    prisma.journalEntry.count({ where: { companyId } }),
    prisma.stockMovement.count({ where: { companyId } }),
    prisma.cashSession.count({ where: { register: { agency: { companyId } } } }),
    prisma.item.count({ where: { companyId } }),
    prisma.customer.count({ where: { companyId, code: { not: COUNTER_CUSTOMER_CODE } } }),
    prisma.supplier.count({ where: { companyId } }),
    prisma.bankAccount.count({ where: { companyId } }),
  ]);
  return { documents, purchases, payments, entries, movements, cashSessions, items, customers, suppliers, bankAccounts };
}

/**
 * Efface les données dans la transaction fournie, des enfants vers les parents.
 * "restore" = "all" + client comptoir et numérotation (remplacés par la sauvegarde).
 */
export async function wipeCompanyData(tx: Prisma.TransactionClient, companyId: string, mode: ResetMode | "restore", auxCodes: string[] = []) {
  const raw = (sql: string) => tx.$executeRawUnsafe(sql, companyId);
  const agencyFilter = { agency: { companyId } };

  await raw("DELETE FROM `advance_allocations` WHERE company_id = ?");
  await raw("DELETE FROM `advance_buyers` WHERE company_id = ?");
  await raw("DELETE FROM `counter_buyer_documents` WHERE company_id = ?");
  await raw("DELETE FROM `counter_buyers` WHERE company_id = ?");
  await raw("DELETE FROM `sales_rep_documents` WHERE company_id = ?");

  await tx.approvalRequest.deleteMany({ where: { companyId } });
  await tx.customerPayment.deleteMany({ where: { companyId } });
  await tx.supplierPayment.deleteMany({ where: { companyId } });
  await tx.supplierInvoice.deleteMany({ where: { companyId } });
  await tx.purchaseOrder.deleteMany({ where: { companyId } });
  await tx.salesDocument.deleteMany({ where: { companyId } });

  await tx.cashMovement.deleteMany({ where: { session: { register: agencyFilter } } });
  await tx.cashSession.deleteMany({ where: { register: agencyFilter } });
  await tx.bankTransaction.deleteMany({ where: { account: { companyId } } });
  await tx.bankAccount.updateMany({ where: { companyId }, data: { balance: 0, statementBalance: 0, statementDate: null } });

  await tx.dsfValidation.deleteMany({ where: { companyId } });
  await tx.dsfStatement.deleteMany({ where: { companyId } });
  await tx.dsfNote.deleteMany({ where: { companyId } });
  await tx.revisionFinding.deleteMany({ where: { companyId } });
  await tx.revisionRun.deleteMany({ where: { companyId } });
  await tx.entryValidationBatch.deleteMany({ where: { companyId } });
  await tx.periodClose.deleteMany({ where: { companyId } });
  await tx.journalEntry.deleteMany({ where: { companyId } });

  await tx.fixedAsset.deleteMany({ where: { companyId } });
  await tx.stockMovement.deleteMany({ where: { companyId } });
  await tx.stockLevel.deleteMany({ where: agencyFilter });
  await tx.stockTransfer.deleteMany({ where: { companyId } });
  await tx.stockInventory.deleteMany({ where: { companyId } });

  await tx.notification.deleteMany({ where: { companyId } });
  await tx.syncOperation.deleteMany({ where: { companyId } });
  if (mode === "restore") await tx.documentSequence.deleteMany({ where: { companyId } });
  else await tx.documentSequence.updateMany({ where: { companyId }, data: { nextNumber: 1, lastResetYear: null } });
  await tx.companySetting.deleteMany({ where: { companyId, OR: OPERATION_SETTING_PREFIXES.map((p) => ({ key: { startsWith: p } })) } });

  if (mode !== "operations") {
    await raw("DELETE FROM `sales_rep_product_targets` WHERE company_id = ?");
    await raw("DELETE FROM `sales_rep_targets` WHERE rep_id IN (SELECT id FROM `sales_reps` WHERE company_id = ?)");
    await raw("DELETE FROM `sales_rep_customers` WHERE company_id = ?");
    await raw("DELETE FROM `sales_reps` WHERE company_id = ?");
    await tx.item.deleteMany({ where: { companyId } });
    await tx.itemCategory.deleteMany({ where: { companyId } });
    await tx.customer.deleteMany({ where: mode === "restore" ? { companyId } : { companyId, code: { not: COUNTER_CUSTOMER_CODE } } });
    await tx.supplier.deleteMany({ where: { companyId } });
    await tx.bankAccount.deleteMany({ where: { companyId } });
    await tx.companySetting.deleteMany({ where: { companyId, OR: RECORD_SETTING_PREFIXES.map((p) => ({ key: { startsWith: p } })) } });
    // Comptes auxiliaires 411xxxx / 401xxxx des tiers supprimés (plus aucune écriture).
    if (mode === "all" && auxCodes.length) {
      // En deux temps : sur MariaDB, Prisma échoue (« accounts.id does not exist ») quand un
      // deleteMany filtre sur la relation parent / enfants de la même table.
      const unused = await tx.account.findMany({ where: { companyId, code: { in: auxCodes }, children: { none: {} }, budgetLines: { none: {} } }, select: { id: true } });
      await tx.account.deleteMany({ where: { id: { in: unused.map((a) => a.id) } } });
    }
  }

}

export async function resetCompanyData(
  ctx: SessionContext,
  input: { mode: ResetMode; password: string; confirm: string },
): Promise<{ ok: true; backupFile: string | null; backupId: string } | { ok: false; error: string }> {
  if (!canResetData(ctx)) return { ok: false, error: "Réservé à l'administrateur de l'entreprise." };
  const companyId = ctx.companyId!;
  const mode: ResetMode = input.mode === "all" ? "all" : "operations";
  if (input.confirm.trim().toUpperCase() !== RESET_CONFIRM[mode]) {
    return { ok: false, error: `Tapez exactement « ${RESET_CONFIRM[mode]} » pour confirmer.` };
  }
  if (!(await checkPassword(ctx, input.password))) return { ok: false, error: "Mot de passe incorrect." };

  // 1. Sauvegarde obligatoire : sans elle, rien n'est effacé.
  const backup = await runBackup({ companyId, dbUser: ctx.dbUser }, "MANUAL");
  if (!backup.ok) return { ok: false, error: `Sauvegarde impossible, aucune donnée n'a été effacée : ${backup.error}` };

  await ensureSalesRepTables();
  const auxCodes =
    mode === "all"
      ? (await prisma.companySetting.findMany({ where: { companyId, OR: [{ key: { startsWith: "aux.customer." } }, { key: { startsWith: "aux.supplier." } }] }, select: { value: true } }))
          .map((s) => (typeof s.value === "string" ? s.value : null))
          .filter((c): c is string => !!c)
      : [];

  // 2. Effacement en une transaction (tout ou rien), des enfants vers les parents.
  await prisma.$transaction(
    async (tx) => {
      await wipeCompanyData(tx, companyId, mode, auxCodes);

      await logAudit(
        {
          companyId,
          userId: ctx.dbUser!.id,
          action: "delete",
          entity: "company_data",
          entityId: companyId,
          detail:
            mode === "all"
              ? `Suppression de toutes les données (opérations et fiches) — sauvegarde préalable ${backup.run.filePath}`
              : `Réinitialisation des opérations — sauvegarde préalable ${backup.run.filePath}`,
        },
        tx,
      );
    },
    { timeout: 300_000, maxWait: 20_000 },
  );

  return { ok: true, backupFile: backup.run.filePath, backupId: backup.run.id };
}
