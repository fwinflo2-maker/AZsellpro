// Points de restauration conservés en base : le dossier `backups/` du serveur
// peut disparaître à chaque mise à jour de l'application, la base non.
// Table hors Prisma, créée à la demande (comme les vendeuses).

import { gunzipSync, gzipSync } from "node:zlib";
import { prisma } from "@/lib/prisma";

let ready: Promise<unknown> | null = null;
function ensureTable() {
  ready ??= prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS \`restore_points\` (
    \`run_id\` VARCHAR(191) NOT NULL,
    \`company_id\` VARCHAR(191) NOT NULL,
    \`label\` VARCHAR(160) NULL,
    \`data\` LONGBLOB NOT NULL,
    INDEX \`restore_points_company_id_idx\`(\`company_id\`),
    PRIMARY KEY (\`run_id\`)
  ) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`).catch((e) => {
    ready = null;
    throw e;
  });
  return ready;
}

export async function saveRestorePoint(companyId: string, runId: string, json: string, label?: string | null) {
  await ensureTable();
  await prisma.$executeRaw`INSERT INTO restore_points (run_id, company_id, label, data) VALUES (${runId}, ${companyId}, ${label?.trim().slice(0, 160) || null}, ${gzipSync(json)})`;
}

export async function readRestorePoint(companyId: string, runId: string): Promise<string | null> {
  await ensureTable();
  const rows = await prisma.$queryRaw<{ data: Uint8Array }[]>`SELECT data FROM restore_points WHERE run_id = ${runId} AND company_id = ${companyId}`;
  return rows[0] ? gunzipSync(Buffer.from(rows[0].data)).toString("utf8") : null;
}

export async function restorePointLabels(companyId: string): Promise<Map<string, string>> {
  await ensureTable();
  const rows = await prisma.$queryRaw<{ run_id: string; label: string | null }[]>`SELECT run_id, label FROM restore_points WHERE company_id = ${companyId}`;
  return new Map(rows.map((r) => [r.run_id, r.label ?? ""]));
}

export async function deleteRestorePoints(companyId: string) {
  await ensureTable();
  await prisma.$executeRaw`DELETE FROM restore_points WHERE company_id = ${companyId}`;
}
