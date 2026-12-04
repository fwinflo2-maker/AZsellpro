// Test de fumée du cycle de vente : facture → validation (stock + écriture VE) → paiement.
// Usage : npx tsx scripts/e2e-sale.ts
import { DocType } from "@prisma/client";
import { prisma } from "../src/lib/prisma";
import { createSalesDocument, validateInvoice, registerCustomerPayment } from "../src/lib/sales";

async function main() {
  const company = await prisma.company.findFirstOrThrow();
  const agency = await prisma.agency.findFirstOrThrow({ where: { companyId: company.id, code: "AGA" } });
  const customer = await prisma.customer.findFirstOrThrow({ where: { companyId: company.id } });
  const items = await prisma.item.findMany({ where: { companyId: company.id }, take: 2 });
  const user = await prisma.user.findFirstOrThrow({ where: { email: "admin@azsellpro.ci" } });
  const ctx = { companyId: company.id, agencyId: agency.id, userId: user.id };

  const before = await prisma.stockLevel.findMany({ where: { agencyId: agency.id, itemId: { in: items.map(i => i.id) } } });
  console.log("Stock avant :", before.map(s => `${s.itemId.slice(-4)}=${s.quantity}`).join(" "));

  const doc = await createSalesDocument(ctx, {
    type: DocType.INVOICE,
    customerId: customer.id,
    lines: items.map((it) => ({
      itemId: it.id,
      description: it.name,
      quantity: 2,
      unitPrice: Number(it.salePrice),
    })),
  });
  console.log(`Facture créée : ${doc.reference} — total ${doc.total} (attendu ${2 * (Number(items[0].salePrice) + Number(items[1].salePrice)) * 1.18})`);

  await validateInvoice(ctx, doc.id);
  const after = await prisma.stockLevel.findMany({ where: { agencyId: agency.id, itemId: { in: items.map(i => i.id) } } });
  console.log("Stock après  :", after.map(s => `${s.itemId.slice(-4)}=${s.quantity}`).join(" "));

  const movements = await prisma.stockMovement.count({ where: { reference: doc.reference } });
  const entries = await prisma.journalEntry.findMany({ where: { sourceId: doc.id }, include: { lines: { include: { account: true } } } });
  console.log(`Mouvements stock : ${movements} | Écritures : ${entries.length}`);
  for (const e of entries) {
    const d = e.lines.reduce((s, l) => s + Number(l.debit), 0);
    const c = e.lines.reduce((s, l) => s + Number(l.credit), 0);
    console.log(`  ${e.reference ?? "-"} ${e.label} | débit ${d} = crédit ${c} | ${e.lines.map(l => `${l.account.code}:${l.debit || l.credit}`).join(" ")}`);
  }

  await registerCustomerPayment(ctx, { customerId: customer.id, documentId: doc.id, method: "cash", amount: 10000, reference: "ESP-001" });
  const paid = await prisma.salesDocument.findUniqueOrThrow({ where: { id: doc.id } });
  console.log(`Statut après paiement partiel : ${paid.status} (payé ${paid.paidAmount} / ${paid.total})`);

  const payEntries = await prisma.journalEntry.count({ where: { sourceType: "payment" } });
  console.log(`Écritures de paiement : ${payEntries}`);
}

main().catch((e) => { console.error("ÉCHEC:", e.message); process.exit(1); }).finally(() => prisma.$disconnect());
