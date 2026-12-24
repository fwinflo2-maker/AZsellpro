// Règlement global : un seul montant réparti sur les factures ouvertes d'un
// tiers, des plus anciennes aux plus récentes. Chaque part est un règlement
// normal (écriture, caisse / banque, lettrage).

import { DocStatus, DocType } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { registerCustomerPayment, isCounterCustomer, type SalesContext } from "@/lib/sales";
import { paySupplierInvoice } from "@/lib/purchases";
import { assertOpenCashSession, payingCashSession } from "@/lib/cash";

export type BulkMethod = "cash" | "bank" | "mobile_money" | "check";

export interface BulkPart {
  /** Identifiant du règlement créé (reçu PDF). */
  paymentId: string;
  /** Facture imputée, ou null pour le surplus gardé en avance. */
  invoice: string | null;
  amount: number;
}

const cents = (n: number) => Math.round(n * 100) / 100;

function failure(done: BulkPart[], e: unknown): Error {
  const message = e instanceof Error ? e.message : "Erreur lors du règlement.";
  if (!done.length) return new Error(message);
  const total = cents(done.reduce((s, p) => s + p.amount, 0));
  return new Error(`${message} — ${total.toLocaleString("fr-FR")} FCFA sont déjà enregistrés (${done.map((p) => p.invoice ?? "avance").join(", ")}) : ne ressaisissez que le reste.`);
}

/** Client : le surplus éventuel reste en avance sur son compte. */
export async function allocateCustomerPayment(
  ctx: SalesContext,
  input: { customerId: string; method: BulkMethod; amount: number; reference?: string; bankAccountId?: string; paidAt?: Date },
): Promise<BulkPart[]> {
  const amount = cents(Number(input.amount));
  if (!(amount > 0)) throw new Error("Montant de paiement invalide.");
  const customer = await prisma.customer.findFirst({ where: { id: input.customerId, companyId: ctx.companyId }, select: { code: true } });
  if (!customer || isCounterCustomer(customer)) throw new Error("Le règlement global concerne un client enregistré.");
  if (input.method === "cash") await assertOpenCashSession(prisma, ctx.agencyId);

  const invoices = await prisma.salesDocument.findMany({
    where: {
      companyId: ctx.companyId, agencyId: ctx.agencyId, customerId: input.customerId, type: DocType.INVOICE,
      status: { in: [DocStatus.VALIDATED, DocStatus.PARTIALLY_PAID] },
    },
    select: { id: true, reference: true, total: true, paidAmount: true },
    orderBy: [{ issueDate: "asc" }, { createdAt: "asc" }],
  });

  const done: BulkPart[] = [];
  let left = amount;
  try {
    for (const inv of invoices) {
      if (left <= 0.005) break;
      const part = Math.min(left, cents(Number(inv.total) - Number(inv.paidAmount)));
      if (part <= 0.005) continue;
      const payment = await registerCustomerPayment(ctx, { ...input, documentId: inv.id, amount: part });
      done.push({ paymentId: payment.id, invoice: inv.reference, amount: part });
      left = cents(left - part);
    }
    if (left > 0.005) {
      const payment = await registerCustomerPayment(ctx, { ...input, documentId: undefined, amount: left });
      done.push({ paymentId: payment.id, invoice: null, amount: left });
    }
  } catch (e) {
    throw failure(done, e);
  }
  return done;
}

/** Fournisseur : pas de surplus, le montant ne dépasse pas le total dû. */
export async function allocateSupplierPayment(
  ctx: { companyId: string; agencyId: string; userId?: string | null },
  input: { supplierId: string; method: BulkMethod; amount: number; reference?: string; bankAccountId?: string },
): Promise<number> {
  const amount = cents(Number(input.amount));
  if (!(amount > 0)) throw new Error("Montant de paiement invalide.");
  // Vérifié sur le total avant de commencer : pas de règlement à moitié passé.
  if (input.method === "cash") await payingCashSession(prisma, ctx.agencyId, ctx.userId, amount);

  const invoices = await prisma.supplierInvoice.findMany({
    where: { companyId: ctx.companyId, agencyId: ctx.agencyId, supplierId: input.supplierId, status: { not: "PAID" } },
    select: { id: true, reference: true, total: true, paidAmount: true },
    orderBy: [{ invoiceDate: "asc" }, { createdAt: "asc" }],
  });
  const due = cents(invoices.reduce((s, i) => s + Number(i.total) - Number(i.paidAmount), 0));
  if (amount > due + 0.005) throw new Error(`Montant supérieur au total dû (${due.toLocaleString("fr-FR")} FCFA).`);

  const done: BulkPart[] = [];
  let left = amount;
  try {
    for (const inv of invoices) {
      if (left <= 0.005) break;
      const part = Math.min(left, cents(Number(inv.total) - Number(inv.paidAmount)));
      if (part <= 0.005) continue;
      await paySupplierInvoice(ctx, { invoiceId: inv.id, method: input.method, amount: part, reference: input.reference, bankAccountId: input.bankAccountId });
      done.push({ paymentId: "", invoice: inv.reference, amount: part });
      left = cents(left - part);
    }
  } catch (e) {
    throw failure(done, e);
  }
  return done.length;
}
