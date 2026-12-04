// Paramétrage versionné (PROMPT E) — chaque changement est audité avec
// avant/après et incrémente la version du paramètre.

import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { logAudit } from "@/lib/audit";

type Tx = Prisma.TransactionClient;

/** Comptes SYSCOHADA révisé utilisés par les écritures automatiques. */
export const DEFAULT_ACCOUNT_KEYS = [
  { key: "sales.revenue", label: "Compte de produit des ventes (ex. 701)", example: "701" },
  { key: "sales.vat", label: "TVA facturée — SYSCOHADA révisé (ex. 443 / 4431)", example: "443" },
  { key: "sales.customer", label: "Clients — factures à payer (ex. 411)", example: "411" },
  { key: "sales.cash", label: "Caisse (ex. 571)", example: "571" },
  { key: "sales.bank", label: "Banque (ex. 521)", example: "521" },
  { key: "purchases.expense", label: "Achats de marchandises (ex. 601)", example: "601" },
  { key: "purchases.vat", label: "TVA récupérable — SYSCOHADA révisé (ex. 445 / 4452)", example: "445" },
  { key: "purchases.supplier", label: "Fournisseurs (ex. 401)", example: "401" },
  { key: "stock.inventory", label: "Stock de marchandises (ex. 311)", example: "311" },
  { key: "cash.variance", label: "Écarts de caisse (ex. 658)", example: "658" },
] as const;

export async function getSetting(companyId: string, key: string) {
  return prisma.companySetting.findUnique({ where: { companyId_key: { companyId, key } } });
}

export async function getSettings(companyId: string, prefix?: string) {
  const rows = await prisma.companySetting.findMany({
    where: { companyId, ...(prefix ? { key: { startsWith: prefix } } : {}) },
    orderBy: { key: "asc" },
  });
  return new Map(rows.map((r) => [r.key, r]));
}

export async function getDefaultAccounts(companyId: string): Promise<Record<string, string>> {
  const rows = await prisma.companySetting.findMany({
    where: { companyId, key: { startsWith: "account." } },
  });
  const out: Record<string, string> = {};
  for (const r of rows) out[r.key.slice("account.".length)] = String(r.value);
  return out;
}

/**
 * Enregistre un paramètre : upsert + version++ + audit avant/après.
 * `confirm` est exigé côté appelant pour les paramètres sensibles
 * (taxes, numérotation) — la confirmation UI n'est pas une sécurité.
 */
export async function setSetting(
  ctx: { companyId: string; dbUser?: { id: string } | null },
  key: string,
  value: Prisma.InputJsonValue,
  opts: { sensitive?: boolean } = {},
  tx?: Tx,
) {
  const client = tx ?? prisma;
  const existing = await client.companySetting.findUnique({
    where: { companyId_key: { companyId: ctx.companyId, key } },
  });
  const saved = await client.companySetting.upsert({
    where: { companyId_key: { companyId: ctx.companyId, key } },
    create: { companyId: ctx.companyId, key, value, version: 1, updatedById: ctx.dbUser?.id ?? null },
    update: { value, version: { increment: 1 }, updatedById: ctx.dbUser?.id ?? null },
  });
  await logAudit(
    {
      companyId: ctx.companyId,
      userId: ctx.dbUser?.id ?? null,
      action: opts.sensitive ? "update_sensitive" : "update",
      entity: "company_setting",
      entityId: saved.id,
      detail: `Paramètre « ${key} » v${saved.version} : ${JSON.stringify(existing?.value ?? null)} → ${JSON.stringify(value)}`,
    },
    tx,
  );
  return saved;
}

/** Supprime un paramètre (retour aux défauts) avec audit. */
export async function deleteSetting(
  ctx: { companyId: string; dbUser?: { id: string } | null },
  key: string,
) {
  const existing = await prisma.companySetting.findUnique({
    where: { companyId_key: { companyId: ctx.companyId, key } },
  });
  if (!existing) return { ok: false as const, error: "Paramètre inexistant." };
  await prisma.companySetting.delete({ where: { id: existing.id } });
  await logAudit({
    companyId: ctx.companyId,
    userId: ctx.dbUser?.id ?? null,
    action: "delete",
    entity: "company_setting",
    entityId: existing.id,
    detail: `Paramètre « ${key} » supprimé (était : ${JSON.stringify(existing.value)})`,
  });
  return { ok: true as const };
}
