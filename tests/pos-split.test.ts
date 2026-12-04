// Non-régression AN-06 : paiement ventilé multi-moyens au POS.
// Exécution : npx tsx tests/pos-split.test.ts  (base de test seedée)
import { prisma } from "@/lib/prisma";
import { posCheckout } from "@/lib/pos";

let failures = 0;
function check(name: string, cond: boolean) {
  if (cond) console.log(`  ✔ ${name}`);
  else { failures++; console.error(`  ✘ ${name}`); }
}

async function main() {
  console.log("POS — paiement ventilé");
  const company = await prisma.company.findFirstOrThrow();
  const agency = await prisma.agency.findFirstOrThrow({ where: { companyId: company.id, code: "AGA" } });
  const item = await prisma.item.findFirstOrThrow({ where: { companyId: company.id, sku: "ART-A" } });
  const ctx = { companyId: company.id, agencyId: agency.id, userId: null };

  const qty = 1;
  const unitPrice = Number(item.salePrice);
  const expectedTtc = Math.round(unitPrice * 1.18 * 100) / 100;

  // Paiement mixte : moitié espèces + moitié chèque (montants forcés au total).
  const half = Math.round((expectedTtc / 2) * 100) / 100;
  const res = await posCheckout(ctx, {
    lines: [{ itemId: item.id, description: item.name, quantity: qty, unitPrice }],
    payments: [
      { method: "cash", amount: half },
      { method: "check", amount: Math.round((expectedTtc - half) * 100) / 100 },
    ],
    receivedAmount: half + 500,
  });
  check(`ticket ${res.reference} encaissé`, res.status === "PAID");
  check(`total TTC = ${expectedTtc}`, res.total === expectedTtc);
  check(`rendu sur part espèces = 500`, res.change === 500);

  const doc = await prisma.salesDocument.findFirstOrThrow({
    where: { companyId: company.id, reference: res.reference },
    include: { payments: true },
  });
  check("2 règlements enregistrés", doc.payments.length === 2);
  check("doc soldé PAID", doc.status === "PAID");

  // Somme incohérente → refus
  let refused = false;
  try {
    await posCheckout(ctx, {
      lines: [{ itemId: item.id, description: item.name, quantity: qty, unitPrice }],
      payments: [
        { method: "cash", amount: 100 },
        { method: "check", amount: 100 },
      ],
    });
  } catch {
    refused = true;
  }
  check("somme ≠ total refusée", refused);

  // Paiement nul → refus
  refused = false;
  try {
    await posCheckout(ctx, {
      lines: [{ itemId: item.id, description: item.name, quantity: qty, unitPrice }],
      payments: [
        { method: "cash", amount: expectedTtc },
        { method: "check", amount: 0 },
      ],
    });
  } catch {
    refused = true;
  }
  check("paiement à 0 refusé", refused);

  if (failures > 0) {
    console.error(`\n${failures} test(s) en échec.`);
    process.exit(1);
  }
  console.log("\nTests POS ventilé : OK.");
  await prisma.$disconnect();
}

main().catch(async (e) => {
  console.error(e);
  await prisma.$disconnect();
  process.exit(1);
});
