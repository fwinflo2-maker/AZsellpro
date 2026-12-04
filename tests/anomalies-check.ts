// Tests ciblés d'anomalies — base azsellpro_test uniquement.
import { prisma } from "../src/lib/prisma";
import { DocType } from "@prisma/client";
import { createSalesDocument, validateSalesDocument, registerCustomerPayment } from "../src/lib/sales";

async function main() {
  const company = await prisma.company.findFirstOrThrow();
  const agencies = await prisma.agency.findMany({ where: { companyId: company.id } });
  const aga = agencies.find((a) => a.code === "AGA")!;
  const agb = agencies.find((a) => a.code === "AGB")!;
  const customer = await prisma.customer.findFirstOrThrow({ where: { companyId: company.id } });
  const item = await prisma.item.findFirstOrThrow({ where: { companyId: company.id, isActive: true } });

  const ctxAga = { companyId: company.id, agencyId: aga.id, userId: null };
  const ctxAgb = { companyId: company.id, agencyId: agb.id, userId: null };

  // Stock avant
  const lvlBefore = await prisma.stockLevel.findUnique({ where: { agencyId_itemId: { agencyId: aga.id, itemId: item.id } } });
  const stockBefore = Number(lvlBefore?.quantity ?? 0);
  console.log(`Stock ${item.sku} @AGA avant: ${stockBefore}`);

  // ─── 1. Avoir (CREDIT_NOTE) : validation ───
  const avoir = await createSalesDocument(ctxAga, {
    type: DocType.CREDIT_NOTE,
    customerId: customer.id,
    lines: [{ itemId: item.id, description: item.name, quantity: 1, unitPrice: 1000, taxRate: 18 }],
  });
  console.log(`Avoir créé: ${avoir.reference} total=${avoir.total}`);
  // Approuver le circuit AVOIR directement (on teste l'effet de la validation, pas le circuit).
  await prisma.approvalRequest.updateMany({
    where: { documentId: avoir.id, status: "EN_ATTENTE" },
    data: { status: "APPROUVE", decidedAt: new Date() },
  });
  const movementsBefore = await prisma.stockMovement.count({ where: { reference: avoir.reference } });
  const entriesBefore = await prisma.journalEntry.count({ where: { reference: avoir.reference } });
  await validateSalesDocument(ctxAga, avoir.id);
  const after = await prisma.salesDocument.findUniqueOrThrow({ where: { id: avoir.id } });
  const lvlAfter = await prisma.stockLevel.findUnique({ where: { agencyId_itemId: { agencyId: aga.id, itemId: item.id } } });
  const movementsAfter = await prisma.stockMovement.count({ where: { reference: avoir.reference } });
  const entriesAfter = await prisma.journalEntry.count({ where: { reference: avoir.reference } });
  console.log(`Avoir validé status=${after.status} | stock ${stockBefore}→${Number(lvlAfter?.quantity ?? 0)} | mouvements ${movementsBefore}→${movementsAfter} | écritures ${entriesBefore}→${entriesAfter}`);

  // ─── 2. Paiement inter-agences (IDOR) ───
  // Facture AGA existante (FAC-2026-00002) — on tente de la payer avec un ctx AGB.
  const facAga = await prisma.salesDocument.findFirst({
    where: { companyId: company.id, agencyId: aga.id, type: DocType.INVOICE, status: { in: ["VALIDATED", "PARTIALLY_PAID"] } },
  });
  if (facAga) {
    const remaining = Number(facAga.total) - Number(facAga.paidAmount);
    try {
      const pay = await registerCustomerPayment(ctxAgb, {
        customerId: facAga.customerId, documentId: facAga.id, method: "bank",
        amount: Math.min(1000, remaining), reference: "TEST-IDOR",
      });
      console.log(`IDOR: paiement AGB sur facture AGA ${facAga.reference} ACCEPTÉ (id=${pay.id})`);
    } catch (e) {
      console.log(`IDOR: paiement AGB sur facture AGA REFUSÉ — ${(e as Error).message}`);
    }
  } else {
    console.log("IDOR: aucune facture AGA à tester");
  }

  // ─── 3. Audit non chaîné ───
  const total = await prisma.auditLog.count({ where: { companyId: company.id } });
  const hashed = await prisma.auditLog.count({ where: { companyId: company.id, hash: { not: null } } });
  console.log(`Audit: ${total} entrées, ${hashed} chaînées, ${total - hashed} NON chaînées`);

  await prisma.$disconnect();
}
main().catch((e) => { console.error(e); process.exit(1); });
