// Balance âgée par tiers (fenêtre « Balance âgée » / Aging) — ventilation du
// solde de chaque client ou fournisseur par ancienneté d'échéance.
//
// Cohérence avec la balance tiers : le total de chaque ligne est le SOLDE
// COMPTABLE du tiers (grand livre). Les factures ouvertes sont ventilées par
// retard ; la différence (acomptes, avoirs non imputés, soldes d'ouverture,
// écritures manuelles) est présentée dans « Non ventilé ».

import { prisma } from "@/lib/prisma";
import type { SessionContext } from "@/lib/session";
import { tiersLedger } from "@/lib/tiers-ledger";
import type { TiersKind } from "@/lib/tiers-accounts";

export const AGING_BUCKETS = ["Non échu", "1-30 j", "31-60 j", "61-90 j", "+90 j"] as const;
export type AgingBucket = (typeof AGING_BUCKETS)[number];

export interface AgingRow {
  id: string;
  code: string;
  name: string;
  buckets: number[]; // même ordre que AGING_BUCKETS
  /** Solde comptable non expliqué par les factures ouvertes. */
  other: number;
  /** Solde du tiers dans son sens normal (créance client / dette fournisseur). */
  total: number;
  maxLate: number;
  creditLimit: number;
}

const r2 = (v: number) => Math.round(v * 100) / 100;
const DAY = 86_400_000;

function bucketOf(daysLate: number): number {
  if (daysLate <= 0) return 0;
  if (daysLate <= 30) return 1;
  if (daysLate <= 60) return 2;
  if (daysLate <= 90) return 3;
  return 4;
}

export async function buildAging(ctx: SessionContext, kind: TiersKind) {
  const companyId = ctx.companyId!;
  const agencyId = ctx.agency?.id;
  const today = new Date();
  const ledger = await tiersLedger(companyId, kind, { agencyIds: agencyId ? [agencyId] : null });

  // Factures ouvertes : reste dû + date d'échéance (à défaut : date + délai du tiers).
  const open: { partyId: string; rest: number; due: Date }[] = [];
  const parties = new Map<string, { code: string; name: string; creditLimit: number }>();
  if (kind === "customer") {
    const [docs, customers] = await Promise.all([
      prisma.salesDocument.findMany({
        where: { companyId, type: "INVOICE", status: { in: ["VALIDATED", "PARTIALLY_PAID"] }, ...(agencyId ? { agencyId } : {}) },
        select: { customerId: true, total: true, paidAmount: true, issueDate: true, dueDate: true, customer: { select: { paymentTermsDays: true } } },
      }),
      prisma.customer.findMany({ where: { companyId }, select: { id: true, code: true, name: true, creditLimit: true } }),
    ]);
    for (const c of customers) parties.set(c.id, { code: c.code, name: c.name, creditLimit: Number(c.creditLimit) });
    for (const d of docs) {
      const rest = Number(d.total) - Number(d.paidAmount);
      if (rest > 0.005) open.push({ partyId: d.customerId, rest, due: d.dueDate ?? new Date(d.issueDate.getTime() + d.customer.paymentTermsDays * DAY) });
    }
  } else {
    const [invs, suppliers] = await Promise.all([
      prisma.supplierInvoice.findMany({
        where: { companyId, status: { in: ["UNPAID", "PARTIAL"] }, ...(agencyId ? { agencyId } : {}) },
        select: { supplierId: true, total: true, paidAmount: true, invoiceDate: true, dueDate: true, supplier: { select: { paymentTermsDays: true } } },
      }),
      prisma.supplier.findMany({ where: { companyId }, select: { id: true, code: true, name: true } }),
    ]);
    for (const s of suppliers) parties.set(s.id, { code: s.code, name: s.name, creditLimit: 0 });
    for (const d of invs) {
      const rest = Number(d.total) - Number(d.paidAmount);
      if (rest > 0.005) open.push({ partyId: d.supplierId, rest, due: d.dueDate ?? new Date(d.invoiceDate.getTime() + d.supplier.paymentTermsDays * DAY) });
    }
  }

  const rows = new Map<string, AgingRow>();
  const rowOf = (id: string) => {
    let r = rows.get(id);
    if (!r) {
      const p = parties.get(id);
      r = { id, code: p?.code ?? "?", name: p?.name ?? "Tiers supprimé", buckets: [0, 0, 0, 0, 0], other: 0, total: 0, maxLate: 0, creditLimit: p?.creditLimit ?? 0 };
      rows.set(id, r);
    }
    return r;
  };
  for (const o of open) {
    const late = Math.floor((today.getTime() - o.due.getTime()) / DAY);
    const r = rowOf(o.partyId);
    r.buckets[bucketOf(late)] += o.rest;
    r.maxLate = Math.max(r.maxLate, late);
  }
  // Solde comptable (sens normal : client = débit − crédit ; fournisseur = crédit − débit).
  for (const [id, t] of ledger.byParty) {
    const bal = kind === "customer" ? t.debit - t.credit : t.credit - t.debit;
    if (Math.abs(bal) < 0.005 && !rows.has(id)) continue;
    rowOf(id).total = bal;
  }
  const out = [...rows.values()].map((r) => {
    const buckets = r.buckets.map(r2);
    const sum = buckets.reduce((a, b) => a + b, 0);
    return { ...r, buckets, total: r2(r.total), other: r2(r.total - sum) };
  }).filter((r) => Math.abs(r.total) > 0.005 || r.buckets.some((b) => b > 0.005));
  out.sort((a, b) => b.total - a.total);

  const totals = {
    buckets: AGING_BUCKETS.map((_, i) => r2(out.reduce((s, r) => s + r.buckets[i], 0))),
    other: r2(out.reduce((s, r) => s + r.other, 0)),
    total: r2(out.reduce((s, r) => s + r.total, 0)),
  };
  return { kind, today, rows: out, totals };
}
