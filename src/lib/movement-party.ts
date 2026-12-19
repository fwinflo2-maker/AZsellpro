// Tiers d'un mouvement de stock : client (vente, avoir) ou fournisseur (achat,
// retour), retrouvé par la référence du document porté par le mouvement.

import { prisma } from "@/lib/prisma";
import { ensureSalesRepTables } from "@/lib/sales-reps";

/** Référence du document, sans préfixe d'opération ni motif ajouté. */
export function documentRef(reference: string | null | undefined): string {
  return (reference ?? "").split(" · ")[0].replace(/^(POS|Comptant|Remboursement) /, "").trim();
}

/** Nom du client ou du fournisseur par référence de document (clé = référence nettoyée). */
export async function partiesByReference(companyId: string, references: (string | null | undefined)[]): Promise<Map<string, string>> {
  const refs = [...new Set(references.map(documentRef).filter(Boolean))];
  const out = new Map<string, string>();
  if (!refs.length) return out;
  await ensureSalesRepTables();
  const [sales, orders, invoices] = await Promise.all([
    prisma.salesDocument.findMany({ where: { companyId, reference: { in: refs } }, select: { id: true, reference: true, customer: { select: { name: true } } } }),
    prisma.purchaseOrder.findMany({ where: { companyId, reference: { in: refs } }, select: { reference: true, supplier: { select: { name: true } } } }),
    prisma.supplierInvoice.findMany({ where: { companyId, reference: { in: refs } }, select: { reference: true, supplier: { select: { name: true } } } }),
  ]);
  for (const o of orders) out.set(o.reference, o.supplier.name);
  for (const i of invoices) out.set(i.reference, i.supplier.name);
  if (sales.length) {
    const ids = sales.map((s) => s.id);
    const buyers = await prisma.$queryRawUnsafe<{ document_id: string; name: string }[]>(
      `SELECT d.document_id, b.name FROM counter_buyer_documents d JOIN counter_buyers b ON b.id = d.buyer_id WHERE d.company_id = ? AND d.document_id IN (${ids.map(() => "?").join(",")})`,
      companyId, ...ids,
    );
    const buyerOf = new Map(buyers.map((b) => [b.document_id, b.name]));
    for (const s of sales) out.set(s.reference, buyerOf.get(s.id) ? `${buyerOf.get(s.id)} (comptoir)` : s.customer.name);
  }
  return out;
}
