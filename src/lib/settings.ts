// Paramétrage versionné (PROMPT E) — chaque changement est audité avec
// avant/après et incrémente la version du paramètre.

import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { logAudit } from "@/lib/audit";

type Tx = Prisma.TransactionClient;

/** Comptes SYSCOHADA révisé utilisés par les écritures automatiques. */
/**
 * Comptes des écritures automatiques : `example` est le compte SYSCOHADA utilisé
 * sans réglage, `prefix` la famille du plan dans laquelle il doit être choisi.
 */
export const DEFAULT_ACCOUNT_KEYS = [
  { key: "sales.revenue", label: "Ventes (produit)", example: "701", prefix: "70" },
  { key: "sales.vat", label: "TVA facturée", example: "443", prefix: "44" },
  { key: "sales.centimes", label: "Centimes additionnels (TVA facturée à défaut)", example: "443", prefix: "44" },
  { key: "sales.customer", label: "Clients", example: "411", prefix: "41" },
  { key: "sales.cash", label: "Caisse", example: "571", prefix: "57" },
  { key: "purchases.expense", label: "Achats de marchandises", example: "601", prefix: "60" },
  { key: "purchases.vat", label: "TVA récupérable", example: "445", prefix: "44" },
  { key: "purchases.supplier", label: "Fournisseurs", example: "401", prefix: "40" },
  { key: "stock.inventory", label: "Stock de marchandises", example: "311", prefix: "3" },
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

/** Comptes réglés différemment des comptes usuels, pour les annoncer à l'écran. */
export async function configuredAccounts(companyId: string): Promise<Record<string, string>> {
  const rows = await prisma.companySetting.findMany({
    where: { companyId, key: { in: DEFAULT_ACCOUNT_KEYS.map((k) => `account.${k.key}`) } },
    select: { key: true, value: true },
  });
  const map: Record<string, string> = {};
  for (const k of DEFAULT_ACCOUNT_KEYS) {
    const value = rows.find((r) => r.key === `account.${k.key}`)?.value;
    // Les centimes partagent le 443 de la TVA : ils ne doivent pas le renommer.
    if (k.key !== "sales.centimes" && typeof value === "string" && value.trim() && value.trim() !== k.example) map[k.example] = value.trim();
  }
  return map;
}
