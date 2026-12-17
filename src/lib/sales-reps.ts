// Module Vendeuses (anciennement profil « Commercial »).
//
// Les vendeuses (commerciales) ne sont pas des comptes utilisateurs : ce sont
// les personnes qui amènent les clients comptoir (« Monsieur tout le monde »)
// dans la boutique. Les clients enregistrés de l'agence ne sont PAS liés à une
// vendeuse. Le directeur
// général (administrateur) les déclare, fixe leurs objectifs journaliers et
// suit leurs ventes.
//
// Tables (créées au démarrage, sans migration Prisma) :
//   sales_reps            — fiche vendeuse (agence, téléphone, objectif / jour)
//   sales_rep_targets     — objectif d'un jour précis (remplace l'objectif par défaut)
//   sales_rep_documents   — vente (document) → vendeuse
//   sales_rep_customers   — (réservée, non utilisée)
//
// Attribution d'une ligne de vente : vendeuse du document, sinon celle du
// document d'origine (avoir → facture).

import { randomUUID } from "node:crypto";
import { DocType } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { POSTED_SALES_STATUSES, lineHt, type DateRange } from "@/lib/sales-metrics";

export const SALES_REP_DDL = [
  `CREATE TABLE IF NOT EXISTS \`sales_reps\` (
    \`id\` VARCHAR(191) NOT NULL,
    \`company_id\` VARCHAR(191) NOT NULL,
    \`agency_id\` VARCHAR(191) NULL,
    \`name\` VARCHAR(191) NOT NULL,
    \`phone\` VARCHAR(64) NULL,
    \`daily_target\` DECIMAL(18,2) NOT NULL DEFAULT 0,
    \`is_active\` BOOLEAN NOT NULL DEFAULT true,
    \`created_at\` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    INDEX \`sales_reps_company_idx\`(\`company_id\`),
    PRIMARY KEY (\`id\`)
  ) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS \`sales_rep_targets\` (
    \`rep_id\` VARCHAR(191) NOT NULL,
    \`target_date\` DATE NOT NULL,
    \`amount\` DECIMAL(18,2) NOT NULL DEFAULT 0,
    PRIMARY KEY (\`rep_id\`, \`target_date\`)
  ) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS \`sales_rep_documents\` (
    \`document_id\` VARCHAR(191) NOT NULL,
    \`rep_id\` VARCHAR(191) NOT NULL,
    \`company_id\` VARCHAR(191) NOT NULL,
    \`created_at\` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    INDEX \`sales_rep_documents_rep_idx\`(\`rep_id\`),
    PRIMARY KEY (\`document_id\`)
  ) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS \`sales_rep_customers\` (
    \`customer_id\` VARCHAR(191) NOT NULL,
    \`rep_id\` VARCHAR(191) NOT NULL,
    \`company_id\` VARCHAR(191) NOT NULL,
    INDEX \`sales_rep_customers_rep_idx\`(\`rep_id\`),
    PRIMARY KEY (\`customer_id\`)
  ) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`,
  // Objectifs de vente par produit (voir lib/sales-targets.ts).
  `CREATE TABLE IF NOT EXISTS \`sales_rep_product_targets\` (
    \`id\` VARCHAR(191) NOT NULL,
    \`company_id\` VARCHAR(191) NOT NULL,
    \`rep_id\` VARCHAR(191) NOT NULL,
    \`item_id\` VARCHAR(191) NOT NULL,
    \`start_date\` DATE NOT NULL,
    \`end_date\` DATE NOT NULL,
    \`quantity\` DECIMAL(18,3) NOT NULL,
    UNIQUE INDEX \`sales_rep_product_targets_key\`(\`rep_id\`, \`item_id\`, \`start_date\`, \`end_date\`),
    INDEX \`sales_rep_product_targets_company_idx\`(\`company_id\`, \`start_date\`),
    PRIMARY KEY (\`id\`)
  ) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`,
  // Acheteurs au comptoir (nom saisi à la vente, voir lib/counter-buyers.ts).
  `CREATE TABLE IF NOT EXISTS \`counter_buyers\` (
    \`id\` VARCHAR(191) NOT NULL,
    \`company_id\` VARCHAR(191) NOT NULL,
    \`agency_id\` VARCHAR(191) NULL,
    \`name\` VARCHAR(191) NOT NULL,
    \`name_key\` VARCHAR(191) NOT NULL,
    \`phone\` VARCHAR(64) NULL,
    \`created_at\` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    \`last_purchase_at\` DATETIME(3) NULL,
    INDEX \`counter_buyers_company_idx\`(\`company_id\`, \`name_key\`),
    PRIMARY KEY (\`id\`)
  ) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`,
  // Avances clients (lib/advances.ts) : imputations et acheteur comptoir.
  `CREATE TABLE IF NOT EXISTS \`advance_allocations\` (
    \`id\` VARCHAR(191) NOT NULL,
    \`company_id\` VARCHAR(191) NOT NULL,
    \`payment_id\` VARCHAR(191) NOT NULL,
    \`document_id\` VARCHAR(191) NOT NULL,
    \`amount\` DECIMAL(18,2) NOT NULL,
    \`created_at\` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    INDEX \`advance_allocations_payment_idx\`(\`company_id\`, \`payment_id\`),
    INDEX \`advance_allocations_document_idx\`(\`document_id\`),
    PRIMARY KEY (\`id\`)
  ) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS \`advance_buyers\` (
    \`payment_id\` VARCHAR(191) NOT NULL,
    \`buyer_id\` VARCHAR(191) NOT NULL,
    \`company_id\` VARCHAR(191) NOT NULL,
    PRIMARY KEY (\`payment_id\`)
  ) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS \`counter_buyer_documents\` (
    \`document_id\` VARCHAR(191) NOT NULL,
    \`buyer_id\` VARCHAR(191) NOT NULL,
    \`company_id\` VARCHAR(191) NOT NULL,
    INDEX \`counter_buyer_documents_buyer_idx\`(\`buyer_id\`),
    PRIMARY KEY (\`document_id\`)
  ) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`,
];

let ensured: Promise<void> | null = null;
/** Crée les tables si besoin (une fois par processus). */
export function ensureSalesRepTables(): Promise<void> {
  ensured ??= (async () => {
    for (const sql of SALES_REP_DDL) await prisma.$executeRawUnsafe(sql);
  })().catch((e) => {
    ensured = null;
    throw e;
  });
  return ensured;
}

export interface SalesRep {
  id: string;
  agencyId: string | null;
  name: string;
  phone: string | null;
  dailyTarget: number;
  isActive: boolean;
}

const num = (v: unknown) => Number(v ?? 0);
const dayKey = (d: Date) => d.toISOString().slice(0, 10);

export async function listSalesReps(companyId: string, opts: { activeOnly?: boolean; agencyIds?: string[] } = {}): Promise<SalesRep[]> {
  await ensureSalesRepTables();
  const rows = await prisma.$queryRaw<{ id: string; agency_id: string | null; name: string; phone: string | null; daily_target: unknown; is_active: unknown }[]>`
    SELECT id, agency_id, name, phone, daily_target, is_active FROM sales_reps WHERE company_id = ${companyId} ORDER BY name`;
  return rows
    .map((r) => ({ id: r.id, agencyId: r.agency_id, name: r.name, phone: r.phone, dailyTarget: num(r.daily_target), isActive: Boolean(Number(r.is_active)) }))
    .filter((r) => (!opts.activeOnly || r.isActive) && (!opts.agencyIds || !r.agencyId || opts.agencyIds.includes(r.agencyId)));
}

export async function saveSalesRep(companyId: string, input: { id?: string; name: string; phone?: string | null; agencyId?: string | null; dailyTarget: number; isActive?: boolean }): Promise<string> {
  await ensureSalesRepTables();
  const name = input.name.trim();
  if (!name) throw new Error("Le nom de la vendeuse est obligatoire.");
  if (!(input.dailyTarget >= 0)) throw new Error("Objectif journalier invalide.");
  const agencyId = input.agencyId || null;
  if (agencyId) {
    const ok = await prisma.agency.findFirst({ where: { id: agencyId, companyId }, select: { id: true } });
    if (!ok) throw new Error("Agence inconnue.");
  }
  const phone = input.phone?.trim() || null;
  const active = input.isActive ?? true;
  if (input.id) {
    const n = await prisma.$executeRaw`UPDATE sales_reps SET name = ${name}, phone = ${phone}, agency_id = ${agencyId}, daily_target = ${input.dailyTarget}, is_active = ${active} WHERE id = ${input.id} AND company_id = ${companyId}`;
    if (!n) throw new Error("Vendeuse introuvable.");
    return input.id;
  }
  const id = randomUUID();
  await prisma.$executeRaw`INSERT INTO sales_reps (id, company_id, agency_id, name, phone, daily_target, is_active) VALUES (${id}, ${companyId}, ${agencyId}, ${name}, ${phone}, ${input.dailyTarget}, ${active})`;
  return id;
}

export async function deleteSalesRep(companyId: string, id: string): Promise<"deleted" | "deactivated"> {
  await ensureSalesRepTables();
  const used = await prisma.$queryRaw<{ n: bigint }[]>`SELECT COUNT(*) AS n FROM sales_rep_documents WHERE rep_id = ${id} AND company_id = ${companyId}`;
  if (Number(used[0]?.n ?? 0) > 0) {
    await prisma.$executeRaw`UPDATE sales_reps SET is_active = false WHERE id = ${id} AND company_id = ${companyId}`;
    return "deactivated";
  }
  await prisma.$executeRaw`DELETE FROM sales_rep_customers WHERE rep_id = ${id} AND company_id = ${companyId}`;
  await prisma.$executeRaw`DELETE FROM sales_rep_targets WHERE rep_id = ${id}`;
  await prisma.$executeRaw`DELETE FROM sales_rep_product_targets WHERE rep_id = ${id} AND company_id = ${companyId}`;
  await prisma.$executeRaw`DELETE FROM sales_reps WHERE id = ${id} AND company_id = ${companyId}`;
  return "deleted";
}

async function assertRep(companyId: string, repId: string) {
  const r = await prisma.$queryRaw<{ id: string }[]>`SELECT id FROM sales_reps WHERE id = ${repId} AND company_id = ${companyId}`;
  if (!r.length) throw new Error("Vendeuse inconnue.");
}

/** Objectif d'un jour précis (montant < 0 ou null = retour à l'objectif par défaut). */
export async function setDayTarget(companyId: string, repId: string, date: string, amount: number | null) {
  await ensureSalesRepTables();
  await assertRep(companyId, repId);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error("Date invalide.");
  if (amount == null || amount < 0) {
    await prisma.$executeRaw`DELETE FROM sales_rep_targets WHERE rep_id = ${repId} AND target_date = ${date}`;
    return;
  }
  await prisma.$executeRaw`INSERT INTO sales_rep_targets (rep_id, target_date, amount) VALUES (${repId}, ${date}, ${amount}) ON DUPLICATE KEY UPDATE amount = VALUES(amount)`;
}

export async function dayTargets(repIds: string[], from: string, to: string): Promise<Map<string, number>> {
  await ensureSalesRepTables();
  const out = new Map<string, number>();
  if (!repIds.length) return out;
  const rows = await prisma.$queryRawUnsafe<{ rep_id: string; target_date: Date; amount: unknown }[]>(
    `SELECT rep_id, target_date, amount FROM sales_rep_targets WHERE target_date >= ? AND target_date <= ? AND rep_id IN (${repIds.map(() => "?").join(",")})`,
    from, to, ...repIds,
  );
  for (const r of rows) out.set(`${r.rep_id}:${dayKey(new Date(r.target_date))}`, num(r.amount));
  return out;
}

/** Rattache une vente à une vendeuse (null = détacher). */
export async function assignDocumentRep(companyId: string, documentId: string, repId: string | null) {
  await ensureSalesRepTables();
  if (!repId) {
    await prisma.$executeRaw`DELETE FROM sales_rep_documents WHERE document_id = ${documentId} AND company_id = ${companyId}`;
    return;
  }
  await assertRep(companyId, repId);
  await prisma.$executeRaw`INSERT INTO sales_rep_documents (document_id, rep_id, company_id) VALUES (${documentId}, ${repId}, ${companyId}) ON DUPLICATE KEY UPDATE rep_id = VALUES(rep_id)`;
}

/** Vendeuse qui a amené un client enregistré (null = aucune). */
export async function assignCustomerRep(companyId: string, customerId: string, repId: string | null) {
  await ensureSalesRepTables();
  if (!repId) {
    await prisma.$executeRaw`DELETE FROM sales_rep_customers WHERE customer_id = ${customerId} AND company_id = ${companyId}`;
    return;
  }
  await assertRep(companyId, repId);
  await prisma.$executeRaw`INSERT INTO sales_rep_customers (customer_id, rep_id, company_id) VALUES (${customerId}, ${repId}, ${companyId}) ON DUPLICATE KEY UPDATE rep_id = VALUES(rep_id)`;
}

export async function customerRepMap(companyId: string): Promise<Map<string, string>> {
  await ensureSalesRepTables();
  const rows = await prisma.$queryRaw<{ customer_id: string; rep_id: string }[]>`SELECT customer_id, rep_id FROM sales_rep_customers WHERE company_id = ${companyId}`;
  return new Map(rows.map((r) => [r.customer_id, r.rep_id]));
}

export async function documentRepMap(companyId: string): Promise<Map<string, string>> {
  await ensureSalesRepTables();
  const rows = await prisma.$queryRaw<{ document_id: string; rep_id: string }[]>`SELECT document_id, rep_id FROM sales_rep_documents WHERE company_id = ${companyId}`;
  return new Map(rows.map((r) => [r.document_id, r.rep_id]));
}

/** Les ventes au client comptoir doivent indiquer la vendeuse dès qu'il en existe une. */
export async function requiresRepForCounter(companyId: string, agencyId: string): Promise<boolean> {
  const reps = await listSalesReps(companyId, { activeOnly: true, agencyIds: [agencyId] });
  return reps.length > 0;
}

// ─── Lignes de vente détaillées (vendeuses, rapports) ────────────────────────

export interface SaleLine {
  date: string;
  documentId: string;
  reference: string;
  isCreditNote: boolean;
  agencyId: string;
  customerId: string;
  customerCode: string;
  customerName: string;
  paymentMethod: string | null;
  /** Nom saisi de l'acheteur (vente au client comptoir). */
  buyerName: string | null;
  repId: string | null;
  itemId: string | null;
  sku: string;
  label: string;
  categoryId: string | null;
  quantity: number;
  /** Prix unitaire HT net (montant / quantité). */
  unitPrice: number;
  /** Montant HT net (remise globale proratisée, négatif pour un avoir). */
  amount: number;
  /** Prix d'achat unitaire. */
  purchasePrice: number;
  cost: number;
  margin: number;
}

/**
 * Lignes de factures et d'avoirs validés d'une période (HT, mêmes règles que
 * `computeSalesMetrics`), avec la vendeuse attribuée.
 */
export async function loadSaleLines(companyId: string, agencyIds: string[], range: DateRange): Promise<SaleLine[]> {
  if (!agencyIds.length) return [];
  const [rows, docReps] = await Promise.all([
    prisma.documentLine.findMany({
      where: {
        document: {
          companyId,
          type: { in: [DocType.INVOICE, DocType.CREDIT_NOTE] },
          status: { in: [...POSTED_SALES_STATUSES] },
          agencyId: { in: agencyIds },
          issueDate: range,
        },
      },
      select: {
        description: true, quantity: true, total: true, taxRate: true, itemId: true,
        item: { select: { sku: true, name: true, purchasePrice: true, categoryId: true } },
        document: {
          select: {
            id: true, reference: true, type: true, subtotal: true, agencyId: true, issueDate: true, parentId: true, paymentMethod: true,
            customerId: true, customer: { select: { code: true, name: true } },
          },
        },
      },
      orderBy: [{ document: { issueDate: "asc" } }, { document: { reference: "asc" } }],
    }),
    documentRepMap(companyId),
  ]);

  // Nom saisi de l'acheteur pour les ventes au client comptoir.
  const { documentBuyerMap } = await import("@/lib/counter-buyers");
  const buyers = await documentBuyerMap([...new Set(rows.flatMap((r) => [r.document.id, r.document.parentId ?? ""]))]);

  const htByDoc = new Map<string, number>();
  for (const r of rows) htByDoc.set(r.document.id, (htByDoc.get(r.document.id) ?? 0) + lineHt(num(r.total), num(r.taxRate)));

  return rows.map((r) => {
    const d = r.document;
    const sumHt = htByDoc.get(d.id) ?? 0;
    const factor = sumHt > 0 ? num(d.subtotal) / sumHt : 1;
    const isCreditNote = d.type === DocType.CREDIT_NOTE;
    const sign = isCreditNote ? -1 : 1;
    const amount = sign * lineHt(num(r.total), num(r.taxRate)) * factor;
    const quantity = sign * num(r.quantity);
    const purchasePrice = num(r.item?.purchasePrice);
    const cost = r.itemId ? quantity * purchasePrice : 0;
    const repId = docReps.get(d.id) ?? (d.parentId ? docReps.get(d.parentId) : undefined) ?? null;
    return {
      date: dayKey(d.issueDate),
      documentId: d.id,
      reference: d.reference,
      isCreditNote,
      agencyId: d.agencyId,
      customerId: d.customerId,
      customerCode: d.customer.code,
      customerName: d.customer.name,
      paymentMethod: d.paymentMethod,
      buyerName: buyers.get(d.id)?.name ?? (d.parentId ? buyers.get(d.parentId)?.name : undefined) ?? null,
      repId,
      itemId: r.itemId,
      sku: r.item?.sku ?? "—",
      label: r.item?.name ?? r.description,
      categoryId: r.item?.categoryId ?? null,
      quantity,
      unitPrice: quantity !== 0 ? amount / quantity : 0,
      amount,
      purchasePrice,
      cost,
      margin: amount - cost,
    };
  });
}

export interface RepDay { date: string; ca: number; target: number; gap: number; pct: number | null }
export interface RepSummary {
  rep: SalesRep;
  ca: number;
  margin: number;
  qty: number;
  tickets: number;
  target: number;
  gap: number;
  pct: number | null;
  today: { ca: number; target: number; gap: number };
  days: RepDay[];
}

/** Jours calendaires entre deux dates ISO incluses. */
export function daysBetween(from: string, to: string): string[] {
  const out: string[] = [];
  const d = new Date(`${from}T00:00:00Z`);
  const end = new Date(`${to}T00:00:00Z`);
  for (let i = 0; d <= end && i < 400; i++) {
    out.push(dayKey(d));
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}

/** Synthèse par vendeuse : CA HT, marge, objectif cumulé, écart, détail par jour. */
export function summarizeReps(reps: SalesRep[], lines: SaleLine[], targets: Map<string, number>, from: string, to: string, today: string): RepSummary[] {
  const days = daysBetween(from, to);
  return reps.map((rep) => {
    const mine = lines.filter((l) => l.repId === rep.id);
    const byDay = new Map<string, number>();
    for (const l of mine) byDay.set(l.date, (byDay.get(l.date) ?? 0) + l.amount);
    const targetOf = (day: string) => targets.get(`${rep.id}:${day}`) ?? rep.dailyTarget;
    const dayRows: RepDay[] = days.map((date) => {
      const ca = byDay.get(date) ?? 0;
      const target = targetOf(date);
      return { date, ca, target, gap: ca - target, pct: target > 0 ? Math.round((ca / target) * 1000) / 10 : null };
    });
    const ca = mine.reduce((s, l) => s + l.amount, 0);
    const target = dayRows.reduce((s, d) => s + d.target, 0);
    const todayCa = byDay.get(today) ?? 0;
    const todayTarget = targetOf(today);
    return {
      rep,
      ca,
      margin: mine.reduce((s, l) => s + l.margin, 0),
      qty: mine.reduce((s, l) => s + l.quantity, 0),
      tickets: new Set(mine.filter((l) => !l.isCreditNote).map((l) => l.documentId)).size,
      target,
      gap: ca - target,
      pct: target > 0 ? Math.round((ca / target) * 1000) / 10 : null,
      today: { ca: todayCa, target: todayTarget, gap: todayCa - todayTarget },
      days: dayRows,
    };
  });
}
