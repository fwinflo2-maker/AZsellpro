// Comptes clients (administration) : clients enregistrés et acheteurs comptoir,
// leurs coordonnées, leurs totaux et leur accès au portail.

import { DocStatus, DocType } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { buyerAccountId, portalStatusMap } from "@/lib/customer-portal";
import { COUNTER_CUSTOMER_CODE } from "@/lib/sales";
import { ensureSalesRepTables } from "@/lib/sales-reps";
import { tiersLedger } from "@/lib/tiers-ledger";

export interface ClientAccountRow {
  /** Identifiant de compte (client, ou `buyer-<id>` au comptoir). */
  id: string;
  kind: "customer" | "counter";
  code: string;
  name: string;
  phone: string | null;
  email: string | null;
  address: string | null;
  agency: string | null;
  invoices: number;
  /** Factures moins avoirs, TTC. */
  purchases: number;
  paid: number;
  /** Versements sans facture (avances). */
  advances: number;
  /** Solde du compte : positif = en faveur du client, négatif = il doit. */
  balance: number;
  lastActivity: string | null;
  isActive: boolean;
  access: { login: string; enabled: boolean; lastLoginAt: string | null } | null;
}

const VALID: DocStatus[] = [DocStatus.VALIDATED, DocStatus.PARTIALLY_PAID, DocStatus.PAID];
const round = (v: number) => Math.round(v * 100) / 100;
const day = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);

export async function listClientAccounts(companyId: string): Promise<ClientAccountRow[]> {
  await ensureSalesRepTables();
  const [customers, access, ledger, buyers, links, advanceLinks, agencies] = await Promise.all([
    prisma.customer.findMany({ where: { companyId, NOT: { code: COUNTER_CUSTOMER_CODE } }, orderBy: { name: "asc" } }),
    portalStatusMap(companyId),
    tiersLedger(companyId, "customer"),
    prisma.$queryRaw<{ id: string; name: string; phone: string | null; agency_id: string | null; last_purchase_at: Date | null }[]>`
      SELECT id, name, phone, agency_id, last_purchase_at FROM counter_buyers WHERE company_id = ${companyId} ORDER BY name`,
    prisma.$queryRaw<{ document_id: string; buyer_id: string }[]>`
      SELECT document_id, buyer_id FROM counter_buyer_documents WHERE company_id = ${companyId}`,
    prisma.$queryRaw<{ payment_id: string; buyer_id: string }[]>`
      SELECT payment_id, buyer_id FROM advance_buyers WHERE company_id = ${companyId}`,
    prisma.agency.findMany({ where: { companyId }, select: { id: true, name: true } }),
  ]);

  const ids = customers.map((c) => c.id);
  const [docSums, paySums, advanceSums] = await Promise.all([
    prisma.salesDocument.groupBy({
      by: ["customerId", "type"],
      where: { companyId, customerId: { in: ids }, status: { in: VALID }, type: { in: [DocType.INVOICE, DocType.CREDIT_NOTE] } },
      _sum: { total: true }, _count: true, _max: { issueDate: true },
    }),
    prisma.customerPayment.groupBy({ by: ["customerId"], where: { companyId, customerId: { in: ids } }, _sum: { amount: true }, _max: { paidAt: true } }),
    prisma.customerPayment.groupBy({ by: ["customerId"], where: { companyId, customerId: { in: ids }, documentId: null }, _sum: { amount: true } }),
  ]);
  const paidBy = new Map(paySums.map((p) => [p.customerId, p]));
  const advanceBy = new Map(advanceSums.map((p) => [p.customerId, Number(p._sum.amount ?? 0)]));

  const registered: ClientAccountRow[] = customers.map((c) => {
    const docs = docSums.filter((d) => d.customerId === c.id);
    const invoice = docs.find((d) => d.type === DocType.INVOICE);
    const credit = docs.find((d) => d.type === DocType.CREDIT_NOTE);
    const totals = ledger.byParty.get(c.id);
    const last = [invoice?._max.issueDate, paidBy.get(c.id)?._max.paidAt]
      .filter((d): d is Date => !!d).sort((a, b) => b.getTime() - a.getTime())[0];
    return {
      id: c.id, kind: "customer", code: c.code, name: c.name, phone: c.phone, email: c.email, address: c.address,
      agency: null,
      invoices: invoice?._count ?? 0,
      purchases: round(Number(invoice?._sum.total ?? 0) - Number(credit?._sum.total ?? 0)),
      paid: Number(paidBy.get(c.id)?._sum.amount ?? 0),
      advances: advanceBy.get(c.id) ?? 0,
      balance: totals ? round(totals.credit - totals.debit) : 0,
      lastActivity: day(last),
      isActive: c.isActive,
      access: toAccess(access.get(c.id)),
    };
  });

  // Acheteurs comptoir : leurs pièces (et celles qui en découlent) et avances.
  const buyerOfDoc = new Map(links.map((l) => [l.document_id, l.buyer_id]));
  const linked = [...buyerOfDoc.keys()];
  const docs = linked.length
    ? await prisma.salesDocument.findMany({
        where: { companyId, OR: [{ id: { in: linked } }, { parentId: { in: linked } }], status: { in: VALID }, type: { in: [DocType.INVOICE, DocType.CREDIT_NOTE] } },
        select: { id: true, parentId: true, type: true, total: true, paidAmount: true, status: true, issueDate: true },
      })
    : [];
  const buyerOfAdvance = new Map(advanceLinks.map((l) => [l.payment_id, l.buyer_id]));
  const payments = linked.length || buyerOfAdvance.size
    ? await prisma.customerPayment.findMany({
        where: { companyId, OR: [{ documentId: { in: [...linked, ...docs.map((d) => d.id)] } }, { id: { in: [...buyerOfAdvance.keys()] } }] },
        select: { id: true, documentId: true, amount: true },
      })
    : [];
  const allocated = await prisma.$queryRaw<{ payment_id: string; total: unknown }[]>`
    SELECT payment_id, SUM(amount) AS total FROM advance_allocations WHERE company_id = ${companyId} GROUP BY payment_id`;
  const usedBy = new Map(allocated.map((a) => [a.payment_id, Number(a.total ?? 0)]));
  const agencyName = new Map(agencies.map((a) => [a.id, a.name]));

  const totals = new Map<string, { invoices: number; purchases: number; paid: number; advances: number; owed: number; available: number; last: Date | null }>();
  const of = (buyerId: string) => {
    let t = totals.get(buyerId);
    if (!t) totals.set(buyerId, (t = { invoices: 0, purchases: 0, paid: 0, advances: 0, owed: 0, available: 0, last: null }));
    return t;
  };
  const docBuyer = new Map<string, string>();
  for (const d of docs) {
    const buyerId = buyerOfDoc.get(d.id) ?? (d.parentId ? buyerOfDoc.get(d.parentId) : undefined);
    if (!buyerId) continue;
    docBuyer.set(d.id, buyerId);
    const t = of(buyerId);
    const sign = d.type === DocType.CREDIT_NOTE ? -1 : 1;
    t.purchases += sign * Number(d.total);
    if (d.status !== DocStatus.PAID) t.owed += sign * (Number(d.total) - Number(d.paidAmount));
    if (d.type === DocType.INVOICE) t.invoices += 1;
    if (!t.last || d.issueDate > t.last) t.last = d.issueDate;
  }
  for (const p of payments) {
    const buyerId = p.documentId ? docBuyer.get(p.documentId) : buyerOfAdvance.get(p.id);
    if (!buyerId) continue;
    const t = of(buyerId);
    const value = Number(p.amount);
    t.paid += value;
    if (!p.documentId) {
      t.advances += value;
      t.available += Math.max(0, value - (usedBy.get(p.id) ?? 0));
    }
  }

  const counter: ClientAccountRow[] = buyers.map((b) => {
    const t = totals.get(b.id);
    const id = buyerAccountId(b.id);
    return {
      id, kind: "counter", code: "Comptoir", name: b.name, phone: b.phone, email: null, address: null,
      agency: b.agency_id ? agencyName.get(b.agency_id) ?? null : null,
      invoices: t?.invoices ?? 0,
      purchases: round(t?.purchases ?? 0),
      paid: round(t?.paid ?? 0),
      advances: round(t?.advances ?? 0),
      balance: round((t?.available ?? 0) - (t?.owed ?? 0)),
      lastActivity: day(t?.last ?? b.last_purchase_at),
      isActive: true,
      access: toAccess(access.get(id)),
    };
  });

  return [...registered, ...counter].sort((a, b) => a.name.localeCompare(b.name, "fr"));
}

function toAccess(a: { email: string; enabled: boolean; lastLoginAt: string | null } | undefined) {
  return a ? { login: a.email, enabled: a.enabled, lastLoginAt: a.lastLoginAt } : null;
}
