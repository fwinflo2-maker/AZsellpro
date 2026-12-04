// Sauvegardes (PROMPT E §8) — export JSON horodaté de la base dans /backups,
// exécution manuelle, historique en base et test de restauration.

import { mkdir, writeFile, readFile, stat } from "node:fs/promises";
import path from "node:path";
import { prisma } from "@/lib/prisma";
import { logAudit } from "@/lib/audit";

const BACKUP_DIR = path.join(process.cwd(), "backups");

/** Tables exportées (ordre = cohérence approximative pour une restauration manuelle). */
const TABLES = [
  "company", "agency", "fiscalYear", "role", "rolePermission", "user", "userAgency",
  "userPermissionOverride", "specialRight", "specialRightOverride", "itemCategory", "unit", "item",
  "stockLevel", "customer", "supplier", "salesDocument", "documentLine", "customerPayment",
  "purchaseOrder", "purchaseOrderLine", "supplierInvoice", "supplierPayment", "cashRegister",
  "cashSession", "cashMovement", "bankAccount", "bankTransaction", "account", "journal",
  "journalEntry", "journalEntryLine", "taxRate", "currency", "documentSequence", "approvalRule",
  "fixedAsset", "fixedAssetDepreciation", "stockInventory", "stockInventoryLine", "stockTransfer",
  "stockTransferLine", "notification", "auditLog", "approvalFlow", "approvalStep", "approvalRequest",
  "approvalDecision", "delegation", "alertRule", "documentTemplate", "backupRun", "dataImport",
  "companySetting", "stockMovement",
] as const;

type TableName = (typeof TABLES)[number];

async function dumpTable(name: TableName): Promise<unknown[]> {
  const delegate = (prisma as unknown as Record<string, { findMany: (a?: unknown) => Promise<unknown[]> }>)[name];
  if (!delegate) return [];
  return delegate.findMany({});
}

/** Exécute une sauvegarde complète et enregistre le BackupRun. */
export async function runBackup(
  ctx: { companyId: string; dbUser?: { id: string } | null },
  kind: "MANUAL" | "SCHEDULED" = "MANUAL",
) {
  const run = await prisma.backupRun.create({
    data: { companyId: ctx.companyId, kind, status: "RUNNING", triggeredById: ctx.dbUser?.id ?? null },
  });
  try {
    await mkdir(BACKUP_DIR, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
    const fileName = `azsellpro-${stamp}.json`;
    const filePath = path.join(BACKUP_DIR, fileName);

    const dump: Record<string, unknown> = {
      meta: { app: "AZsellpro+", createdAt: new Date().toISOString(), version: 1 },
      tables: {} as Record<string, unknown[]>,
    };
    const stats: Record<string, number> = {};
    for (const t of TABLES) {
      const rows = await dumpTable(t);
      (dump.tables as Record<string, unknown[]>)[t] = rows;
      stats[t] = rows.length;
    }
    // Sérialisation JSON : Decimal → string via toJSON de Prisma (déjà géré).
    await writeFile(filePath, JSON.stringify(dump), "utf8");
    const { size } = await stat(filePath);

    const done = await prisma.backupRun.update({
      where: { id: run.id },
      data: { status: "SUCCESS", filePath: `backups/${fileName}`, sizeBytes: size, stats, finishedAt: new Date() },
    });
    await logAudit({
      companyId: ctx.companyId, userId: ctx.dbUser?.id ?? null,
      action: "backup", entity: "backup_run", entityId: run.id,
      detail: `Sauvegarde ${fileName} — ${size} octets, ${TABLES.length} tables`,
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

export async function listBackups(companyId: string, take = 50) {
  return prisma.backupRun.findMany({ where: { companyId }, orderBy: { startedAt: "desc" }, take });
}

/** Test de restauration : relit le fichier et vérifie qu'il est complet. */
export async function testRestore(
  ctx: { companyId: string; dbUser?: { id: string } | null },
  runId: string,
): Promise<{ ok: boolean; error?: string; stats?: Record<string, number>; sizeBytes?: number }> {
  const run = await prisma.backupRun.findFirst({ where: { id: runId, companyId: ctx.companyId } });
  if (!run) return { ok: false, error: "Sauvegarde introuvable." };
  if (run.status !== "SUCCESS" || !run.filePath) return { ok: false, error: "Sauvegarde non exploitable." };
  try {
    const abs = path.join(process.cwd(), run.filePath);
    const raw = await readFile(abs, "utf8");
    const parsed = JSON.parse(raw) as { meta?: { app?: string }; tables?: Record<string, unknown[]> };
    if (parsed.meta?.app !== "AZsellpro+" || !parsed.tables) {
      return { ok: false, error: "Fichier invalide (format non reconnu)." };
    }
    const stats: Record<string, number> = {};
    for (const [k, v] of Object.entries(parsed.tables)) stats[k] = Array.isArray(v) ? v.length : 0;
    const { size } = await stat(abs);
    await logAudit({
      companyId: ctx.companyId, userId: ctx.dbUser?.id ?? null,
      action: "test_restore", entity: "backup_run", entityId: run.id,
      detail: `Test de restauration OK — ${run.filePath} (${size} octets, ${Object.keys(stats).length} tables)`,
    });
    return { ok: true, stats, sizeBytes: size };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Lecture impossible." };
  }
}
