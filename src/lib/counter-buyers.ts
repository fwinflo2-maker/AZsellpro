// Acheteurs au comptoir.
//
// Une vente au comptoir reste rattachée au client comptoir (« Monsieur tout le
// monde », code COMPT-OIR) en comptabilité, mais le nom de l'acheteur (et son
// téléphone, facultatif) est saisi et conservé dans `counter_buyers`. Un même
// nom (+ téléphone) est réutilisé d'une vente à l'autre : on obtient ainsi une
// liste des clients comptoir (relances, statistiques) sans créer de compte
// tiers 411.
//
// Tables créées au démarrage avec celles des vendeuses (lib/sales-reps.ts).

import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { ensureSalesRepTables } from "@/lib/sales-reps";

export interface CounterBuyer {
  id: string;
  name: string;
  phone: string | null;
  lastPurchaseAt: Date | null;
}

export function cleanBuyerName(name: string | null | undefined): string {
  return (name ?? "").replace(/\s+/g, " ").trim().slice(0, 191);
}

function nameKey(name: string): string {
  return cleanBuyerName(name)
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .slice(0, 191);
}

function cleanPhone(phone: string | null | undefined): string | null {
  const p = (phone ?? "").replace(/[^\d+]/g, "").slice(0, 64);
  return p || null;
}

/** Acheteurs comptoir connus (les plus récents d'abord) pour l'autocomplétion. */
export async function listCounterBuyers(companyId: string, limit = 2000): Promise<CounterBuyer[]> {
  await ensureSalesRepTables();
  const rows = await prisma.$queryRaw<{ id: string; name: string; phone: string | null; last_purchase_at: Date | null }[]>`
    SELECT id, name, phone, last_purchase_at FROM counter_buyers
    WHERE company_id = ${companyId}
    ORDER BY COALESCE(last_purchase_at, created_at) DESC
    LIMIT ${limit}`;
  return rows.map((r) => ({ id: r.id, name: r.name, phone: r.phone, lastPurchaseAt: r.last_purchase_at }));
}

/**
 * Rattache l'acheteur (nom saisi) à une vente au comptoir. Réutilise la fiche
 * existante de même nom (et même téléphone si renseigné), sinon la crée.
 */
export async function attachCounterBuyer(
  companyId: string,
  documentId: string,
  input: { name?: string | null; phone?: string | null; agencyId?: string | null },
): Promise<void> {
  const buyerId = await findOrCreateCounterBuyer(companyId, input);
  if (!buyerId) return;
  await prisma.$executeRaw`
    INSERT INTO counter_buyer_documents (document_id, buyer_id, company_id)
    VALUES (${documentId}, ${buyerId}, ${companyId})
    ON DUPLICATE KEY UPDATE buyer_id = VALUES(buyer_id)`;
}

/** Fiche existante de ce nom (et téléphone si renseigné), sans rien créer. */
export async function findCounterBuyer(
  companyId: string,
  input: { name?: string | null; phone?: string | null },
): Promise<{ id: string; phone: string | null } | null> {
  const name = cleanBuyerName(input.name);
  if (!name) return null;
  await ensureSalesRepTables();
  const phone = cleanPhone(input.phone);
  const candidates = await prisma.$queryRaw<{ id: string; phone: string | null }[]>`
    SELECT id, phone FROM counter_buyers WHERE company_id = ${companyId} AND name_key = ${nameKey(name)}`;
  return (phone ? candidates.find((c) => c.phone === phone) ?? candidates.find((c) => !c.phone) : candidates[0]) ?? null;
}

/** Fiche acheteur comptoir de ce nom (et téléphone), créée au besoin. */
export async function findOrCreateCounterBuyer(
  companyId: string,
  input: { name?: string | null; phone?: string | null; agencyId?: string | null },
): Promise<string | null> {
  const name = cleanBuyerName(input.name);
  if (!name) return null;
  await ensureSalesRepTables();
  const key = nameKey(name);
  const phone = cleanPhone(input.phone);
  let buyer = await findCounterBuyer(companyId, input);
  if (!buyer) {
    buyer = { id: randomUUID(), phone };
    await prisma.$executeRaw`
      INSERT INTO counter_buyers (id, company_id, agency_id, name, name_key, phone, last_purchase_at)
      VALUES (${buyer.id}, ${companyId}, ${input.agencyId ?? null}, ${name}, ${key}, ${phone}, NOW(3))`;
  } else {
    await prisma.$executeRaw`
      UPDATE counter_buyers SET name = ${name}, phone = COALESCE(${phone}, phone), last_purchase_at = NOW(3)
      WHERE id = ${buyer.id}`;
  }
  return buyer.id;
}

/** Conversion d'un document (devis → commande → …) : l'acheteur et la vendeuse suivent. */
export async function copyCounterLinks(companyId: string, fromId: string, toId: string): Promise<void> {
  await ensureSalesRepTables();
  await prisma.$executeRaw`
    INSERT IGNORE INTO counter_buyer_documents (document_id, buyer_id, company_id)
    SELECT ${toId}, buyer_id, company_id FROM counter_buyer_documents WHERE document_id = ${fromId} AND company_id = ${companyId}`;
  await prisma.$executeRaw`
    INSERT IGNORE INTO sales_rep_documents (document_id, rep_id, company_id)
    SELECT ${toId}, rep_id, company_id FROM sales_rep_documents WHERE document_id = ${fromId} AND company_id = ${companyId}`;
}

/** Acheteur comptoir de chaque document (document d'origine pour un avoir). */
export async function documentBuyerMap(documentIds: string[]): Promise<Map<string, { id: string; name: string; phone: string | null }>> {
  const out = new Map<string, { id: string; name: string; phone: string | null }>();
  const ids = [...new Set(documentIds.filter(Boolean))];
  if (ids.length === 0) return out;
  await ensureSalesRepTables();
  for (let i = 0; i < ids.length; i += 1000) {
    const chunk = ids.slice(i, i + 1000);
    const rows = await prisma.$queryRawUnsafe<{ document_id: string; id: string; name: string; phone: string | null }[]>(
      `SELECT d.document_id, b.id, b.name, b.phone FROM counter_buyer_documents d
       JOIN counter_buyers b ON b.id = d.buyer_id
       WHERE d.document_id IN (${chunk.map(() => "?").join(",")})`,
      ...chunk,
    );
    for (const r of rows) out.set(r.document_id, { id: r.id, name: r.name, phone: r.phone });
  }
  return out;
}

/** Nom de l'acheteur comptoir d'un document (ou de son document d'origine). */
export async function documentBuyerName(documentId: string, parentId?: string | null): Promise<string | null> {
  const map = await documentBuyerMap([documentId, parentId ?? ""]);
  return map.get(documentId)?.name ?? (parentId ? map.get(parentId)?.name ?? null : null);
}

export interface CounterBuyerStat {
  id: string;
  name: string;
  phone: string | null;
  agencyId: string | null;
  createdAt: Date;
  lastPurchaseAt: Date | null;
  documents: number;
  total: number;
}

/** Acheteurs comptoir avec nombre de ventes et montant TTC (périmètre agences). */
export async function counterBuyerStats(companyId: string, agencyIds: string[], range?: { from: Date; to: Date }): Promise<CounterBuyerStat[]> {
  await ensureSalesRepTables();
  if (agencyIds.length === 0) return [];
  const agencyList = agencyIds.map(() => "?").join(",");
  const dateClause = range ? "AND s.issue_date >= ? AND s.issue_date <= ?" : "";
  const rows = await prisma.$queryRawUnsafe<{
    id: string; name: string; phone: string | null; agency_id: string | null; created_at: Date; last_purchase_at: Date | null; docs: bigint | number; total: unknown;
  }[]>(
    `SELECT b.id, b.name, b.phone, b.agency_id, b.created_at, b.last_purchase_at,
            COUNT(s.id) AS docs,
            COALESCE(SUM(CASE WHEN s.type = 'CREDIT_NOTE' THEN -s.total ELSE s.total END), 0) AS total
     FROM counter_buyers b
     JOIN counter_buyer_documents d ON d.buyer_id = b.id
     JOIN sales_documents s ON s.id = d.document_id
     WHERE b.company_id = ? AND s.agency_id IN (${agencyList})
       AND s.type IN ('INVOICE', 'CREDIT_NOTE') AND s.status NOT IN ('DRAFT', 'CANCELLED') ${dateClause}
     GROUP BY b.id, b.name, b.phone, b.agency_id, b.created_at, b.last_purchase_at
     ORDER BY b.name`,
    companyId, ...agencyIds, ...(range ? [range.from, range.to] : []),
  );
  return rows.map((r) => ({
    id: r.id, name: r.name, phone: r.phone, agencyId: r.agency_id, createdAt: r.created_at, lastPurchaseAt: r.last_purchase_at,
    documents: Number(r.docs), total: Number(r.total ?? 0),
  }));
}
