// Journal des questions posées à Azi : questions non comprises et avis « utile / pas utile ».
// Table créée à la demande (pas de migration Prisma), comme la messagerie.
// Lecture réservée à l'administration ; aucune donnée chiffrée n'est enregistrée,
// seulement le texte de la question et le type de réponse.

import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/prisma";

let ready: Promise<void> | null = null;
function ensure(): Promise<void> {
  ready ??= prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS \`assistant_log\` (
    \`id\` VARCHAR(191) NOT NULL,
    \`company_id\` VARCHAR(191) NOT NULL,
    \`user_id\` VARCHAR(191) NOT NULL,
    \`question\` VARCHAR(1000) NOT NULL,
    \`unknown\` BOOLEAN NOT NULL DEFAULT false,
    \`feedback\` INT NULL,
    \`resolved\` BOOLEAN NOT NULL DEFAULT false,
    \`path\` VARCHAR(200) NULL,
    \`created_at\` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    INDEX \`assistant_log_company_idx\`(\`company_id\`, \`created_at\`),
    PRIMARY KEY (\`id\`)
  ) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`).then(() => undefined).catch((e) => { ready = null; throw e; });
  return ready;
}

/** Enregistre une question ; ne lève jamais d'erreur (le journal ne doit pas gêner l'assistant). */
export async function logQuestion(input: { companyId: string; userId: string; question: string; unknown: boolean; path?: string }): Promise<string | null> {
  try {
    await ensure();
    const id = randomUUID();
    await prisma.$executeRaw`INSERT INTO assistant_log (id, company_id, user_id, question, \`unknown\`, path) VALUES (${id}, ${input.companyId}, ${input.userId}, ${input.question.slice(0, 1000)}, ${input.unknown}, ${input.path?.slice(0, 200) ?? null})`;
    return id;
  } catch {
    return null;
  }
}

export async function setFeedback(companyId: string, userId: string, id: string, value: 1 | -1): Promise<boolean> {
  try {
    await ensure();
    const n = await prisma.$executeRaw`UPDATE assistant_log SET feedback = ${value} WHERE id = ${id} AND company_id = ${companyId} AND user_id = ${userId}`;
    return n > 0;
  } catch {
    return false;
  }
}

export interface LogRow { id: string; question: string; unknown: boolean; feedback: number | null; resolved: boolean; path: string | null; createdAt: Date; count: number }

/** Questions à traiter : non comprises ou jugées inutiles, regroupées par texte identique. */
export async function listToReview(companyId: string, opts: { resolved: boolean }): Promise<{ rows: LogRow[]; total: number; unknown: number; negative: number; positive: number }> {
  try {
    await ensure();
    const rows = await prisma.$queryRaw<{ id: string; question: string; unknown: number | boolean; feedback: number | null; resolved: number | boolean; path: string | null; created_at: Date; n: bigint }[]>`
      SELECT MAX(id) AS id, question, MAX(\`unknown\`) AS \`unknown\`, MIN(feedback) AS feedback, MAX(resolved) AS resolved, MAX(path) AS path, MAX(created_at) AS created_at, COUNT(*) AS n
      FROM assistant_log
      WHERE company_id = ${companyId} AND resolved = ${opts.resolved} AND (\`unknown\` = true OR feedback = -1)
      GROUP BY question ORDER BY n DESC, created_at DESC LIMIT 200`;
    const [stats] = await prisma.$queryRaw<{ total: bigint; unknown: bigint | null; negative: bigint | null; positive: bigint | null }[]>`
      SELECT COUNT(*) AS total, SUM(\`unknown\`) AS \`unknown\`, SUM(feedback = -1) AS negative, SUM(feedback = 1) AS positive
      FROM assistant_log WHERE company_id = ${companyId} AND created_at > (NOW() - INTERVAL 90 DAY)`;
    return {
      rows: rows.map((r) => ({ id: r.id, question: r.question, unknown: !!r.unknown, feedback: r.feedback, resolved: !!r.resolved, path: r.path, createdAt: r.created_at, count: Number(r.n) })),
      total: Number(stats?.total ?? 0), unknown: Number(stats?.unknown ?? 0), negative: Number(stats?.negative ?? 0), positive: Number(stats?.positive ?? 0),
    };
  } catch {
    return { rows: [], total: 0, unknown: 0, negative: 0, positive: 0 };
  }
}

export async function resolveQuestion(companyId: string, question: string, resolved: boolean): Promise<void> {
  await ensure();
  await prisma.$executeRaw`UPDATE assistant_log SET resolved = ${resolved} WHERE company_id = ${companyId} AND question = ${question}`;
}
