// Avances clients : argent reçu avant la livraison de la marchandise.
//
// Une avance est un règlement client SANS facture (customer_payments, document
// vide) : la caisse et l'écriture comptable sont celles d'un encaissement. À la
// validation d'une facture du même client, l'avance disponible est imputée
// (table advance_allocations) et apparaît comme acompte sur la facture.
// Client comptoir : l'avance est rattachée à l'acheteur saisi (advance_buyers),
// pour ne jamais servir à un autre acheteur.
//
// Tables créées au démarrage avec celles des vendeuses (lib/sales-reps.ts).

import { randomUUID } from "node:crypto";
import { DocStatus, DocType, type Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { ensureSalesRepTables } from "@/lib/sales-reps";

type Db = Prisma.TransactionClient | typeof prisma;

const round = (n: number) => Math.round(n * 100) / 100;

export interface Advance {
  id: string;
  date: string;
  customerId: string;
  customer: string;
  buyerId: string | null;
  method: string;
  reference: string | null;
  amount: number;
  /** Déjà servi en marchandise (imputé sur des factures). */
  used: number;
  /** Reste dû au client en marchandise. */
  remaining: number;
}

async function allocatedByPayment(db: Db, companyId: string): Promise<Map<string, number>> {
  const rows = await db.$queryRaw<{ payment_id: string; total: unknown }[]>`
    SELECT payment_id, SUM(amount) AS total FROM advance_allocations WHERE company_id = ${companyId} GROUP BY payment_id`;
  return new Map(rows.map((r) => [r.payment_id, Number(r.total ?? 0)]));
}

/** Montant d'une avance déjà imputé sur des factures. */
export async function advanceUsed(companyId: string, paymentId: string): Promise<number> {
  await ensureSalesRepTables();
  return (await allocatedByPayment(prisma, companyId)).get(paymentId) ?? 0;
}

/** Toutes les avances (les plus anciennes d'abord), avec ce qui reste à servir. */
export async function listAdvances(
  companyId: string,
  opts: { agencyIds?: string[]; customerId?: string; db?: Db } = {},
): Promise<Advance[]> {
  await ensureSalesRepTables();
  const db = opts.db ?? prisma;
  const payments = await db.customerPayment.findMany({
    where: {
      companyId, documentId: null, amount: { gt: 0 },
      ...(opts.customerId ? { customerId: opts.customerId } : {}),
      ...(opts.agencyIds ? { agencyId: { in: opts.agencyIds } } : {}),
    },
    orderBy: { paidAt: "asc" },
    include: { customer: { select: { name: true } } },
  });
  if (!payments.length) return [];
  const [used, buyers] = await Promise.all([
    allocatedByPayment(db, companyId),
    db.$queryRaw<{ payment_id: string; id: string; name: string }[]>`
      SELECT a.payment_id, b.id, b.name FROM advance_buyers a
      JOIN counter_buyers b ON b.id = a.buyer_id WHERE a.company_id = ${companyId}`,
  ]);
  const buyerOf = new Map(buyers.map((b) => [b.payment_id, b]));
  return payments.map((p) => {
    const amount = Number(p.amount);
    const done = used.get(p.id) ?? 0;
    const buyer = buyerOf.get(p.id);
    return {
      id: p.id,
      date: p.paidAt.toISOString().slice(0, 10),
      customerId: p.customerId,
      customer: buyer ? `${buyer.name} (comptoir)` : p.customer.name,
      buyerId: buyer?.id ?? null,
      method: p.method,
      reference: p.reference,
      amount,
      used: round(done),
      remaining: round(Math.max(0, amount - done)),
    };
  });
}

export async function linkAdvanceBuyer(companyId: string, paymentId: string, buyerId: string) {
  await ensureSalesRepTables();
  await prisma.$executeRaw`
    INSERT IGNORE INTO advance_buyers (payment_id, buyer_id, company_id) VALUES (${paymentId}, ${buyerId}, ${companyId})`;
}

/**
 * Avances disponibles d'un client. `buyerId` : acheteur comptoir (chaîne vide
 * pour un client enregistré, null pour un comptoir sans acheteur → rien).
 */
export async function availableAdvances(db: Db, companyId: string, customerId: string, buyerId: string | null): Promise<Advance[]> {
  if (buyerId === null) return [];
  const all = await listAdvances(companyId, { customerId, db });
  return all.filter((a) => a.remaining > 0.005 && (buyerId === "" || a.buyerId === buyerId));
}

/** Impute les avances disponibles sur une facture, dans la transaction de validation. */
export async function applyAdvances(
  tx: Prisma.TransactionClient,
  input: { companyId: string; customerId: string; buyerId: string | null; documentId: string; due: number },
): Promise<number> {
  if (input.buyerId === null || input.due <= 0.005) return 0;
  // Verrou : deux factures validées en même temps ne consomment pas la même avance.
  await tx.$queryRaw`
    SELECT id FROM customer_payments WHERE company_id = ${input.companyId} AND customer_id = ${input.customerId} AND document_id IS NULL FOR UPDATE`;
  let applied = 0;
  for (const a of await availableAdvances(tx, input.companyId, input.customerId, input.buyerId)) {
    const part = round(Math.min(a.remaining, input.due - applied));
    if (part <= 0.005) break;
    await tx.$executeRaw`
      INSERT INTO advance_allocations (id, company_id, payment_id, document_id, amount)
      VALUES (${randomUUID()}, ${input.companyId}, ${a.id}, ${input.documentId}, ${part})`;
    applied = round(applied + part);
  }
  return applied;
}

/** Avances imputées sur une facture (historique imprimé). */
export async function documentAdvances(companyId: string, documentId: string) {
  await ensureSalesRepTables();
  const rows = await prisma.$queryRaw<{ id: string; payment_id: string; amount: unknown }[]>`
    SELECT id, payment_id, amount FROM advance_allocations WHERE company_id = ${companyId} AND document_id = ${documentId}`;
  if (!rows.length) return [];
  const payments = await prisma.customerPayment.findMany({
    where: { id: { in: rows.map((r) => r.payment_id) }, companyId },
    select: { id: true, paidAt: true, method: true, reference: true },
  });
  const byId = new Map(payments.map((p) => [p.id, p]));
  return rows.flatMap((r) => {
    const p = byId.get(r.payment_id);
    return p ? [{ id: r.id, paidAt: p.paidAt, method: p.method, reference: p.reference, amount: Number(r.amount) }] : [];
  });
}

/**
 * Solde du compte du client : positif = avance non servie (« + »), négatif = le
 * client doit. Client enregistré : grand livre. Acheteur comptoir : ses
 * factures non soldées et ses avances (le 411 comptoir mélange tout le monde).
 */
export async function customerBalance(
  companyId: string,
  customerId: string,
  counter: { buyerId: string | null } | null,
): Promise<number | null> {
  if (!counter) {
    const { tiersLedger } = await import("@/lib/tiers-ledger");
    const totals = (await tiersLedger(companyId, "customer")).byParty.get(customerId);
    return totals ? round(totals.credit - totals.debit) : 0;
  }
  if (!counter.buyerId) return null;
  await ensureSalesRepTables();
  const links = await prisma.$queryRaw<{ document_id: string }[]>`
    SELECT document_id FROM counter_buyer_documents WHERE company_id = ${companyId} AND buyer_id = ${counter.buyerId}`;
  const [open, advances] = await Promise.all([
    prisma.salesDocument.aggregate({
      where: {
        companyId, id: { in: links.map((l) => l.document_id) }, type: DocType.INVOICE,
        status: { in: [DocStatus.VALIDATED, DocStatus.PARTIALLY_PAID] },
      },
      _sum: { total: true, paidAmount: true },
    }),
    availableAdvances(prisma, companyId, customerId, counter.buyerId),
  ]);
  const owed = Number(open._sum.total ?? 0) - Number(open._sum.paidAmount ?? 0);
  return round(advances.reduce((s, a) => s + a.remaining, 0) - owed);
}
