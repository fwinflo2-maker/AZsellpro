// Comptes auxiliaires de tiers — SYSCOHADA révisé.
// Chaque client reçoit un sous-compte du collectif clients (411 → 4110001,
// 4110002…) et chaque fournisseur un sous-compte du collectif fournisseurs
// (401 → 4010001…). Les factures, avoirs et règlements sont imputés sur ce
// compte : grand livre, balance et lettrage se lisent client par client, et
// les totaux de classe 41 / 40 restent identiques (le collectif est le parent).
//
// Correspondance tiers → compte conservée dans company_settings
// (`aux.customer.<id>` / `aux.supplier.<id>`) : pas de migration de schéma.
// Désactivable par entreprise (`accounting.auxiliary` = false).

import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";

type Tx = Prisma.TransactionClient;
export type TiersKind = "customer" | "supplier";

const MAP_KEY = (kind: TiersKind, id: string) => `aux.${kind}.${id}`;
const SUFFIX_DIGITS = 4;

export async function auxiliaryEnabled(db: Tx | typeof prisma, companyId: string): Promise<boolean> {
  const row = await db.companySetting.findUnique({
    where: { companyId_key: { companyId, key: "accounting.auxiliary" } },
    select: { value: true },
  });
  return row?.value !== false;
}

/**
 * Code du compte auxiliaire du tiers (créé à la première utilisation).
 * Retourne le collectif si les comptes auxiliaires sont désactivés.
 */
export async function auxAccountCode(
  tx: Tx,
  companyId: string,
  kind: TiersKind,
  partyId: string | null | undefined,
  collectiveCode: string,
): Promise<string> {
  if (!partyId || !(await auxiliaryEnabled(tx, companyId))) return collectiveCode;

  const key = MAP_KEY(kind, partyId);
  const mapped = await tx.companySetting.findUnique({ where: { companyId_key: { companyId, key } }, select: { value: true } });
  if (typeof mapped?.value === "string") {
    const exists = await tx.account.findFirst({ where: { companyId, code: mapped.value }, select: { id: true } });
    if (exists) return mapped.value;
  }

  const party = kind === "customer"
    ? await tx.customer.findFirst({ where: { id: partyId, companyId }, select: { name: true, code: true } })
    : await tx.supplier.findFirst({ where: { id: partyId, companyId }, select: { name: true, code: true } });
  if (!party) return collectiveCode;

  const parent = await tx.account.findFirst({ where: { companyId, code: collectiveCode }, select: { id: true, class: true } });
  if (!parent) return collectiveCode;

  // Prochain numéro libre : collectif + 4 chiffres (4110001, 4110002…).
  const siblings = await tx.account.findMany({
    where: { companyId, code: { startsWith: collectiveCode } },
    select: { code: true },
  });
  let max = 0;
  for (const s of siblings) {
    const rest = s.code.slice(collectiveCode.length);
    if (rest.length === SUFFIX_DIGITS && /^\d+$/.test(rest)) max = Math.max(max, Number(rest));
  }
  const code = `${collectiveCode}${String(max + 1).padStart(SUFFIX_DIGITS, "0")}`;
  await tx.account.create({
    data: { companyId, code, label: `${party.name} (${party.code})`.slice(0, 190), class: parent.class, parentId: parent.id },
  });
  await tx.companySetting.upsert({
    where: { companyId_key: { companyId, key } },
    create: { companyId, key, value: code },
    update: { value: code, version: { increment: 1 } },
  });
  return code;
}

/**
 * Compte tiers sur lequel une pièce a été imputée (pour solder la facture sur
 * le même compte lors du règlement, y compris les factures antérieures à
 * l'activation des comptes auxiliaires, restées sur le collectif).
 */
export async function accountUsedBySource(
  tx: Tx,
  companyId: string,
  sourceType: string,
  sourceId: string,
  collectiveCode: string,
): Promise<string | null> {
  const line = await tx.journalEntryLine.findFirst({
    where: {
      entry: { companyId, sourceType, sourceId },
      account: { code: { startsWith: collectiveCode } },
    },
    select: { account: { select: { code: true } } },
  });
  return line?.account.code ?? null;
}

/** Met à jour le libellé du compte auxiliaire après un changement de nom du tiers. */
export async function syncAuxLabel(companyId: string, kind: TiersKind, partyId: string, name: string, code: string) {
  const mapped = await prisma.companySetting.findUnique({
    where: { companyId_key: { companyId, key: MAP_KEY(kind, partyId) } },
    select: { value: true },
  });
  if (typeof mapped?.value !== "string") return;
  await prisma.account.updateMany({ where: { companyId, code: mapped.value }, data: { label: `${name} (${code})`.slice(0, 190) } });
}

/** Comptes auxiliaires connus d'une entreprise : partyId → code (pour les listes). */
export async function auxAccountMap(companyId: string, kind: TiersKind): Promise<Map<string, string>> {
  const rows = await prisma.companySetting.findMany({
    where: { companyId, key: { startsWith: `aux.${kind}.` } },
    select: { key: true, value: true },
  });
  return new Map(rows.filter((r) => typeof r.value === "string").map((r) => [r.key.slice(`aux.${kind}.`.length), r.value as string]));
}
