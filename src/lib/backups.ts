// Sauvegardes (PROMPT E §8) — export JSON horodaté par société dans /backups,
// exécution manuelle, historique en base et test de restauration.

import { mkdir, writeFile, readFile, stat } from "node:fs/promises";
import path from "node:path";
import { prisma } from "@/lib/prisma";
import { logAudit } from "@/lib/audit";
import { assertBackupCompanyMatch, resolveBackupPath } from "@/lib/backup-guard";
import { readRestorePoint, saveRestorePoint } from "@/lib/restore-points";
import { hiddenRole, hiddenUser, visibleAudit } from "@/lib/principal-admin";

const BACKUP_DIR = path.resolve(process.cwd(), "backups");

async function dumpCompanyTables(companyId: string): Promise<Record<string, unknown[]>> {
  const [
    company,
    agency,
    fiscalYear,
    role,
    rolePermission,
    user,
    userAgency,
    userPermissionOverride,
    specialRight,
    specialRightOverride,
    itemCategory,
    unit,
    item,
    stockLevel,
    customer,
    supplier,
    salesDocument,
    documentLine,
    customerPayment,
    purchaseOrder,
    purchaseOrderLine,
    supplierInvoice,
    supplierPayment,
    cashRegister,
    cashSession,
    cashMovement,
    bankAccount,
    bankTransaction,
    account,
    journal,
    journalEntry,
    journalEntryLine,
    taxRate,
    currency,
    documentSequence,
    approvalRule,
    fixedAsset,
    fixedAssetDepreciation,
    stockInventory,
    stockInventoryLine,
    stockTransfer,
    stockTransferLine,
    notification,
    auditLog,
    approvalFlow,
    approvalStep,
    approvalRequest,
    approvalDecision,
    delegation,
    alertRule,
    documentTemplate,
    backupRun,
    dataImport,
    companySetting,
    stockMovement,
    device,
    syncOperation,
    numberRange,
  ] = await Promise.all([
    prisma.company.findMany({ where: { id: companyId } }),
    prisma.agency.findMany({ where: { companyId } }),
    prisma.fiscalYear.findMany({ where: { companyId } }),
    prisma.role.findMany({ where: { companyId, ...hiddenRole } }),
    prisma.rolePermission.findMany({ where: { role: { companyId, ...hiddenRole } } }),
    prisma.user.findMany({
      where: { companyId, ...hiddenUser },
      select: {
        id: true,
        companyId: true,
        roleId: true,
        name: true,
        email: true,
        phone: true,
        isActive: true,
        mustChangePassword: true,
        totpEnabled: true,
        lastLoginAt: true,
        createdAt: true,
      },
    }),
    prisma.userAgency.findMany({ where: { user: { companyId } } }),
    prisma.userPermissionOverride.findMany({ where: { user: { companyId } } }),
    prisma.specialRight.findMany({ where: { role: { companyId } } }),
    prisma.specialRightOverride.findMany({ where: { user: { companyId } } }),
    prisma.itemCategory.findMany({ where: { companyId } }),
    prisma.unit.findMany({ where: { companyId } }),
    prisma.item.findMany({ where: { companyId } }),
    prisma.stockLevel.findMany({ where: { agency: { companyId } } }),
    prisma.customer.findMany({ where: { companyId } }),
    prisma.supplier.findMany({ where: { companyId } }),
    prisma.salesDocument.findMany({ where: { companyId } }),
    prisma.documentLine.findMany({ where: { document: { companyId } } }),
    prisma.customerPayment.findMany({ where: { companyId } }),
    prisma.purchaseOrder.findMany({ where: { companyId } }),
    prisma.purchaseOrderLine.findMany({ where: { order: { companyId } } }),
    prisma.supplierInvoice.findMany({ where: { companyId } }),
    prisma.supplierPayment.findMany({ where: { companyId } }),
    prisma.cashRegister.findMany({ where: { agency: { companyId } } }),
    prisma.cashSession.findMany({ where: { register: { agency: { companyId } } } }),
    prisma.cashMovement.findMany({ where: { session: { register: { agency: { companyId } } } } }),
    prisma.bankAccount.findMany({ where: { companyId } }),
    prisma.bankTransaction.findMany({ where: { account: { companyId } } }),
    prisma.account.findMany({ where: { companyId } }),
    prisma.journal.findMany({ where: { companyId } }),
    prisma.journalEntry.findMany({ where: { companyId } }),
    prisma.journalEntryLine.findMany({ where: { entry: { companyId } } }),
    prisma.taxRate.findMany({ where: { companyId } }),
    prisma.currency.findMany({ where: { companyId } }),
    prisma.documentSequence.findMany({ where: { companyId } }),
    prisma.approvalRule.findMany({ where: { companyId } }),
    prisma.fixedAsset.findMany({ where: { companyId } }),
    prisma.fixedAssetDepreciation.findMany({ where: { asset: { companyId } } }),
    prisma.stockInventory.findMany({ where: { companyId } }),
    prisma.stockInventoryLine.findMany({ where: { inventory: { companyId } } }),
    prisma.stockTransfer.findMany({ where: { companyId } }),
    prisma.stockTransferLine.findMany({ where: { transfer: { companyId } } }),
    prisma.notification.findMany({ where: { companyId } }),
    visibleAudit(companyId).then((audit) => prisma.auditLog.findMany({ where: { companyId, ...audit } })),
    prisma.approvalFlow.findMany({ where: { companyId } }),
    prisma.approvalStep.findMany({ where: { flow: { companyId } } }),
    prisma.approvalRequest.findMany({ where: { companyId } }),
    prisma.approvalDecision.findMany({ where: { request: { companyId } } }),
    prisma.delegation.findMany({ where: { companyId } }),
    prisma.alertRule.findMany({ where: { companyId } }),
    prisma.documentTemplate.findMany({ where: { companyId } }),
    prisma.backupRun.findMany({ where: { companyId } }),
    prisma.dataImport.findMany({ where: { companyId } }),
    prisma.companySetting.findMany({ where: { companyId } }),
    prisma.stockMovement.findMany({ where: { companyId } }),
    prisma.device.findMany({
      where: { companyId },
      select: {
        id: true,
        companyId: true,
        agencyId: true,
        userId: true,
        name: true,
        platform: true,
        fingerprintHash: true,
        lastSyncAt: true,
        lastSeenAt: true,
        revokedAt: true,
        createdAt: true,
      },
    }),
    prisma.syncOperation.findMany({ where: { companyId } }),
    prisma.numberRange.findMany({ where: { companyId } }),
  ]);

  return {
    company,
    agency,
    fiscalYear,
    role,
    rolePermission,
    user,
    userAgency,
    userPermissionOverride,
    specialRight,
    specialRightOverride,
    itemCategory,
    unit,
    item,
    stockLevel,
    customer,
    supplier,
    salesDocument,
    documentLine,
    customerPayment,
    purchaseOrder,
    purchaseOrderLine,
    supplierInvoice,
    supplierPayment,
    cashRegister,
    cashSession,
    cashMovement,
    bankAccount,
    bankTransaction,
    account,
    journal,
    journalEntry,
    journalEntryLine,
    taxRate,
    currency,
    documentSequence,
    approvalRule,
    fixedAsset,
    fixedAssetDepreciation,
    stockInventory,
    stockInventoryLine,
    stockTransfer,
    stockTransferLine,
    notification,
    auditLog,
    approvalFlow,
    approvalStep,
    approvalRequest,
    approvalDecision,
    delegation,
    alertRule,
    documentTemplate,
    backupRun,
    dataImport,
    companySetting,
    stockMovement,
    device,
    syncOperation,
    numberRange,
  };
}

/** Tables créées au démarrage hors Prisma (vendeuses, acheteurs au comptoir). */
const RAW_TABLES: { name: string; where: string }[] = [
  { name: "sales_reps", where: "company_id = ?" },
  { name: "sales_rep_targets", where: "rep_id IN (SELECT id FROM sales_reps WHERE company_id = ?)" },
  { name: "sales_rep_documents", where: "company_id = ?" },
  { name: "sales_rep_customers", where: "company_id = ?" },
  { name: "sales_rep_product_targets", where: "company_id = ?" },
  { name: "counter_buyers", where: "company_id = ?" },
  { name: "counter_buyer_documents", where: "company_id = ?" },
  { name: "advance_allocations", where: "company_id = ?" },
  { name: "advance_buyers", where: "company_id = ?" },
];

async function dumpRawTables(companyId: string): Promise<Record<string, unknown[]>> {
  const out: Record<string, unknown[]> = {};
  for (const t of RAW_TABLES) {
    try {
      out[t.name] = await prisma.$queryRawUnsafe<unknown[]>(`SELECT * FROM \`${t.name}\` WHERE ${t.where}`, companyId);
    } catch {
      out[t.name] = []; // table absente sur cette base
    }
  }
  const [budgetLine, periodClose] = await Promise.all([
    prisma.budgetLine.findMany({ where: { companyId } }),
    prisma.periodClose.findMany({ where: { companyId } }),
  ]);
  return { ...out, budgetLine, periodClose };
}

/** Exécute une sauvegarde strictement isolée à la société et enregistre le BackupRun. */
export async function runBackup(
  ctx: { companyId: string; dbUser?: { id: string } | null },
  kind: "MANUAL" | "SCHEDULED" = "MANUAL",
  label?: string,
) {
  const run = await prisma.backupRun.create({
    data: { companyId: ctx.companyId, kind, status: "RUNNING", triggeredById: ctx.dbUser?.id ?? null },
  });
  try {
    await mkdir(BACKUP_DIR, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
    const shortCompany = ctx.companyId.replace(/[^a-zA-Z0-9_-]/g, "").slice(-6) || "tenant";
    const fileName = `azsellpro-${shortCompany}-${stamp}.json`;
    const filePath = path.join(BACKUP_DIR, fileName);

    const tables = { ...(await dumpCompanyTables(ctx.companyId)), ...(await dumpRawTables(ctx.companyId)) };
    const dump = {
      meta: { app: "AZsellpro+", companyId: ctx.companyId, createdAt: new Date().toISOString(), version: 2 },
      tables,
    };
    const json = JSON.stringify(dump, (_k, v) => (typeof v === "bigint" ? v.toString() : v));
    await writeFile(filePath, json, "utf8");
    const { size } = await stat(filePath);
    await saveRestorePoint(ctx.companyId, run.id, json, label);

    const stats: Record<string, number> = {};
    for (const [k, rows] of Object.entries(tables)) stats[k] = rows.length;

    const done = await prisma.backupRun.update({
      where: { id: run.id },
      data: { status: "SUCCESS", filePath: `backups/${fileName}`, sizeBytes: size, stats, finishedAt: new Date() },
    });
    await logAudit({
      companyId: ctx.companyId,
      userId: ctx.dbUser?.id ?? null,
      action: "backup",
      entity: "backup_run",
      entityId: run.id,
      detail: `Sauvegarde ${fileName} — ${size} octets, ${Object.keys(tables).length} tables`,
    });
    return { ok: true as const, run: done };
  } catch (e) {
    const message = e instanceof Error ? e.message : "Erreur inconnue";
    await prisma.backupRun.update({
      where: { id: run.id },
      data: { status: "FAILED", error: message, finishedAt: new Date() },
    });
    return { ok: false as const, error: message };
  }
}

/** Contenu d'une sauvegarde réussie de la société (téléchargement). */
export async function readBackupFile(companyId: string, runId: string): Promise<{ fileName: string; content: Buffer } | null> {
  const run = await prisma.backupRun.findFirst({ where: { id: runId, companyId, status: "SUCCESS" } });
  if (!run?.filePath) return null;
  try {
    const abs = resolveBackupPath(BACKUP_DIR, run.filePath);
    const stored = await readRestorePoint(companyId, runId);
    return { fileName: path.basename(abs), content: stored ? Buffer.from(stored, "utf8") : await readFile(abs) };
  } catch {
    return null;
  }
}

export async function listBackups(companyId: string, take = 50) {
  return prisma.backupRun.findMany({ where: { companyId }, orderBy: { startedAt: "desc" }, take });
}

/** Test de restauration : relit le fichier et vérifie son appartenance et son intégrité. */
export async function testRestore(
  ctx: { companyId: string; dbUser?: { id: string } | null },
  runId: string,
): Promise<{ ok: boolean; error?: string; stats?: Record<string, number>; sizeBytes?: number }> {
  const run = await prisma.backupRun.findFirst({ where: { id: runId, companyId: ctx.companyId } });
  if (!run) return { ok: false, error: "Sauvegarde introuvable." };
  if (run.status !== "SUCCESS" || !run.filePath) return { ok: false, error: "Sauvegarde non exploitable." };
  try {
    const abs = resolveBackupPath(BACKUP_DIR, run.filePath);
    const raw = (await readRestorePoint(ctx.companyId, run.id)) ?? (await readFile(abs, "utf8"));
    const parsed = JSON.parse(raw) as { meta?: { app?: string; companyId?: string }; tables?: Record<string, unknown[]> };
    if (parsed.meta?.app !== "AZsellpro+" || !parsed.tables) {
      return { ok: false, error: "Fichier invalide (format non reconnu)." };
    }
    assertBackupCompanyMatch(parsed.meta.companyId, ctx.companyId);
    const stats: Record<string, number> = {};
    for (const [k, v] of Object.entries(parsed.tables)) stats[k] = Array.isArray(v) ? v.length : 0;
    const size = Buffer.byteLength(raw);
    await logAudit({
      companyId: ctx.companyId,
      userId: ctx.dbUser?.id ?? null,
      action: "test_restore",
      entity: "backup_run",
      entityId: run.id,
      detail: `Test de restauration OK — ${run.filePath} (${size} octets, ${Object.keys(stats).length} tables)`,
    });
    return { ok: true, stats, sizeBytes: size };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Lecture impossible." };
  }
}
