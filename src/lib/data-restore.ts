// Restauration d'une sauvegarde JSON (lib/backups.ts) dans l'entreprise courante.
//
// Principe : sauvegarde de sécurité de l'état actuel, puis, dans UNE transaction
// (tout ou rien), effacement des données (wipeCompanyData "restore") et
// réinsertion des lignes de la sauvegarde, des parents vers les enfants.
// La structure (entreprise, agences, utilisateurs, profils, journal d'audit)
// n'est jamais remplacée : le plan comptable, les journaux, taxes, exercices,
// caisses et circuits ne sont que complétés (lignes absentes recréées).

import { readFile } from "node:fs/promises";
import path from "node:path";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { logAudit } from "@/lib/audit";
import { runBackup } from "@/lib/backups";
import { resolveBackupPath } from "@/lib/backup-guard";
import { ensureSalesRepTables } from "@/lib/sales-reps";
import { canResetData, checkPassword, wipeCompanyData } from "@/lib/data-reset";
import type { SessionContext } from "@/lib/session";
import { readRestorePoint } from "@/lib/restore-points";

export const RESTORE_CONFIRM = "RESTAURER";

/** Tables Prisma restaurées, dans l'ordre d'insertion (parents d'abord). */
const RESTORE_ORDER = [
  // Référentiels : complétés seulement (skipDuplicates conserve l'existant).
  "fiscalYear", "account", "journal", "taxRate", "currency", "unit", "cashRegister", "approvalFlow", "approvalStep",
  // Fiches.
  "itemCategory", "item", "stockLevel", "customer", "supplier", "bankAccount",
  // Opérations.
  "salesDocument", "documentLine", "customerPayment",
  "purchaseOrder", "purchaseOrderLine", "supplierInvoice", "supplierPayment",
  "cashSession", "cashMovement", "bankTransaction",
  "journalEntry", "journalEntryLine",
  "fixedAsset", "fixedAssetDepreciation",
  "stockInventory", "stockInventoryLine", "stockTransfer", "stockTransferLine", "stockMovement",
  "approvalRequest", "approvalDecision", "notification", "budgetLine", "periodClose", "documentSequence", "companySetting",
] as const;

/** Tables hors Prisma (vendeuses, acheteurs au comptoir), parents d'abord. */
const RAW_ORDER = [
  "sales_reps", "sales_rep_targets", "sales_rep_customers", "sales_rep_product_targets",
  "sales_rep_documents", "counter_buyers", "counter_buyer_documents",
  "advance_allocations", "advance_buyers",
] as const;

type Row = Record<string, unknown>;
export type Dump = { meta?: { app?: string; companyId?: string; createdAt?: string }; tables?: Record<string, unknown> };

const MODELS = new Map(Prisma.dmmf.datamodel.models.map((m) => [m.name.charAt(0).toLowerCase() + m.name.slice(1), m]));
const ISO_DATE = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})?)?$/;

/** Garde les colonnes du modèle, impose la société, convertit les JSON nuls. */
function sanitize(table: string, row: Row, companyId: string): Row {
  const model = MODELS.get(table)!;
  const out: Row = {};
  for (const f of model.fields) {
    if (f.kind !== "scalar" && f.kind !== "enum") continue;
    if (!(f.name in row)) continue;
    let v = row[f.name];
    if (f.name === "companyId") v = companyId;
    if (f.type === "Json" && v === null) v = Prisma.DbNull;
    out[f.name] = v;
  }
  return out;
}

/** Comptes triés pour que chaque compte parent soit créé avant ses sous-comptes. */
function sortAccounts(rows: Row[]): Row[] {
  const byId = new Map(rows.map((r) => [String(r.id), r]));
  const depth = (r: Row, seen = 0): number => {
    const p = r.parentId ? byId.get(String(r.parentId)) : undefined;
    return p && seen < 20 ? 1 + depth(p, seen + 1) : 0;
  };
  return [...rows].sort((a, b) => depth(a) - depth(b));
}

function rowsOf(dump: Dump, table: string): Row[] {
  const v = dump.tables?.[table];
  return Array.isArray(v) ? (v.filter((r) => r && typeof r === "object") as Row[]) : [];
}

export async function loadDump(companyId: string, source: { runId?: string; content?: string }): Promise<Dump> {
  let text: string;
  if (source.content != null) {
    text = source.content;
  } else {
    const run = await prisma.backupRun.findFirst({ where: { id: source.runId ?? "", companyId, status: "SUCCESS" } });
    if (!run?.filePath) throw new Error("Sauvegarde introuvable.");
    text =
      (await readRestorePoint(companyId, run.id)) ??
      (await readFile(resolveBackupPath(path.resolve(process.cwd(), "backups"), run.filePath), "utf8"));
  }
  let dump: Dump;
  try {
    dump = JSON.parse(text) as Dump;
  } catch {
    throw new Error("Le fichier n'est pas une sauvegarde AZsellpro+ lisible (JSON invalide).");
  }
  if (dump.meta?.app !== "AZsellpro+" || !dump.tables || typeof dump.tables !== "object") {
    throw new Error("Le fichier n'est pas une sauvegarde AZsellpro+.");
  }
  if (dump.meta.companyId !== companyId) {
    throw new Error("Cette sauvegarde appartient à une autre entreprise : restauration refusée.");
  }
  return dump;
}

export async function restoreCompanyData(
  ctx: SessionContext,
  input: { runId?: string; content?: string; password: string; confirm: string },
): Promise<{ ok: true; restored: number; backupId: string; backupDate: string } | { ok: false; error: string }> {
  if (!canResetData(ctx)) return { ok: false, error: "Réservé à l'administrateur de l'entreprise." };
  const companyId = ctx.companyId!;
  if (input.confirm.trim().toUpperCase() !== RESTORE_CONFIRM) return { ok: false, error: `Tapez exactement « ${RESTORE_CONFIRM} » pour confirmer.` };
  if (!(await checkPassword(ctx, input.password))) return { ok: false, error: "Mot de passe incorrect." };

  let dump: Dump;
  try {
    dump = await loadDump(companyId, input);
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Sauvegarde illisible." };
  }

  // Sauvegarde de sécurité de l'état actuel : permet d'annuler la restauration.
  const safety = await runBackup({ companyId, dbUser: ctx.dbUser }, "MANUAL");
  if (!safety.ok) return { ok: false, error: `Sauvegarde de sécurité impossible, rien n'a été modifié : ${safety.error}` };

  try {
    const restored = await performRestore(companyId, ctx.dbUser!.id, dump, safety.run.filePath ?? "");
    return { ok: true, restored, backupId: safety.run.id, backupDate: dump.meta?.createdAt ?? "" };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Restauration impossible." };
  }
}

/** Efface puis réinsère la sauvegarde (une transaction). Renvoie le nombre de lignes insérées. */
export async function performRestore(companyId: string, userId: string, dump: Dump, safetyFile: string): Promise<number> {
  await ensureSalesRepTables();
  let restored = 0;
  let current = "";
  try {
    await prisma.$transaction(
      async (tx) => {
        await wipeCompanyData(tx, companyId, "restore");

        for (const table of RESTORE_ORDER) {
          current = table;
          let rows = rowsOf(dump, table).map((r) => sanitize(table, r, companyId));
          if (table === "account") rows = sortAccounts(rows);
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const delegate = (tx as any)[table] as { createMany: (a: { data: Row[]; skipDuplicates: boolean }) => Promise<{ count: number }> };
          for (let i = 0; i < rows.length; i += 500) {
            const res = await delegate.createMany({ data: rows.slice(i, i + 500), skipDuplicates: true });
            restored += res.count;
          }
        }

        for (const table of RAW_ORDER) {
          current = table;
          for (const row of rowsOf(dump, table)) {
            const cols = Object.keys(row).filter((c) => /^[a-z_]+$/.test(c));
            if (!cols.length) continue;
            const values = cols.map((c) => {
              const v = c === "company_id" ? companyId : row[c];
              return typeof v === "string" && ISO_DATE.test(v) ? new Date(v) : v;
            });
            const sql = `INSERT IGNORE INTO \`${table}\` (${cols.map((c) => `\`${c}\``).join(", ")}) VALUES (${cols.map(() => "?").join(", ")})`;
            restored += await tx.$executeRawUnsafe(sql, ...values);
          }
        }

        current = "";
        await logAudit(
          {
            companyId,
            userId: userId,
            action: "restore",
            entity: "company_data",
            entityId: companyId,
            detail: `Restauration de la sauvegarde du ${dump.meta?.createdAt ?? "?"} (${restored} lignes) — état précédent sauvegardé dans ${safetyFile}`,
          },
          tx,
        );
      },
      { timeout: 600_000, maxWait: 20_000 },
    );
  } catch (e) {
    const msg = e instanceof Error ? e.message.split("\n").filter(Boolean).slice(-1)[0] : "erreur inconnue";
    throw new Error(
      `Restauration annulée, aucune donnée modifiée${current ? ` (table ${current})` : ""} : ${msg}. Vérifiez que les agences et utilisateurs de la sauvegarde existent toujours.`,
    );
  }

  return restored;
}
