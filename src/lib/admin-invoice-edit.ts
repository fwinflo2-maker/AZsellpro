// Correction d'une facture validée par l'administrateur, date comprise.
// Rien n'est effacé : le stock et l'écriture d'origine sont contre-passés (à
// leur date), puis la facture corrigée est repassée à la date choisie.

import { isService } from "@/lib/item-rules";
import { DocStatus, type Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { logAudit } from "@/lib/audit";
import { postJournalEntry } from "@/lib/accounting";
import { auxAccountCode } from "@/lib/tiers-accounts";
import { getCertification } from "@/lib/sfec";
import { isCounterCustomer, resolveSalesAccounts, settleCounterInvoice, type applyDiscount, type computeLines } from "@/lib/sales";
import { getWorkspaceHome } from "@/lib/workspaces";
import type { SessionContext } from "@/lib/session";

/** Seul l'administrateur (direction générale comprise) corrige un document validé. */
export const canEditValidated = (ctx: SessionContext) => {
  if (ctx.godMode) return true;
  const role = getWorkspaceHome(ctx).role;
  return role === "admin" || role === "dg";
};

type Computed = ReturnType<typeof applyDiscount>;
type Lines = Awaited<ReturnType<typeof computeLines>>["lines"];

const round = (n: number) => Math.round(n * 100) / 100;
const dayOf = (d: Date) => d.toISOString().slice(0, 10);

export async function correctInvoice(
  ctx: SessionContext,
  id: string,
  input: { customerId: string; date: Date; dueDate: Date | null; lines: Lines; totals: Computed },
  /** Relèvement d'un prix vendu sous le coût (`lib/below-cost-fix.ts`), ouvert au vendeur. */
  opts: { priceFix?: boolean } = {},
): Promise<string> {
  if (!opts.priceFix && !canEditValidated(ctx)) throw new Error("Seul l'administrateur peut modifier une facture validée.");
  const companyId = ctx.companyId!;
  const userId = ctx.dbUser?.id ?? null;
  if (dayOf(input.date) > dayOf(new Date())) throw new Error("La date ne peut pas être dans le futur.");
  const certification = await getCertification(companyId, id);
  if (certification?.status === "certified") throw new Error("Facture certifiée SFEC : elle ne se modifie pas, corrigez-la par un avoir.");

  const before = await prisma.salesDocument.findFirst({ where: { id, companyId }, include: { customer: true } });
  if (!before) throw new Error("Facture introuvable.");
  const paid = Number(before.paidAmount);
  const counter = isCounterCustomer(before.customer);
  const total = input.totals.total;
  if (total < paid - 0.005) throw new Error(`Le nouveau total est inférieur au montant déjà encaissé (${paid} FCFA) : faites un avoir.`);
  if (input.customerId !== before.customerId && paid > 0) throw new Error("Facture déjà réglée : le client ne peut plus changer.");
  // Complément à encaisser sur une vente au comptoir : la caisse doit être ouverte avant de corriger.
  if (counter && total > paid + 0.005 && (!before.paymentMethod || before.paymentMethod === "cash")) {
    const { assertOpenCashSession } = await import("@/lib/cash");
    await assertOpenCashSession(prisma, before.agencyId);
  }

  await prisma.$transaction(async (tx) => {
    // Verrou : la facture n'a pas bougé depuis sa lecture.
    const locked = await tx.salesDocument.updateMany({
      where: {
        id, companyId, paidAmount: before.paidAmount, updatedAt: before.updatedAt,
        status: { in: [DocStatus.VALIDATED, DocStatus.PARTIALLY_PAID, DocStatus.PAID] },
      },
      data: {
        customerId: input.customerId, issueDate: input.date, dueDate: input.dueDate,
        subtotal: input.totals.subtotal, discount: input.totals.discount, taxTotal: input.totals.taxTotal, total,
        status: paid >= total - 0.005 && total > 0 ? DocStatus.PAID : paid > 0 ? DocStatus.PARTIALLY_PAID : DocStatus.VALIDATED,
      },
    });
    if (!locked.count) throw new Error("Cette facture vient d'être modifiée : rouvrez-la.");

    await moveStock(tx, { companyId, agencyId: before.agencyId, reference: before.reference, date: input.date, oldDate: before.issueDate, lines: input.lines, userId });

    await tx.documentLine.deleteMany({ where: { documentId: id } });
    await tx.documentLine.createMany({
      data: input.lines.map((l) => ({ documentId: id, itemId: l.itemId, description: l.description, quantity: l.quantity, unitPrice: l.unitPrice, discount: l.discount, taxRate: l.taxRate, total: l.total })),
    });

    // Contre-passation du net déjà comptabilisé pour cette facture, puis nouvelle écriture.
    const entries = await tx.journalEntry.findMany({
      where: { companyId, sourceType: "invoice", sourceId: id },
      select: { lines: { select: { debit: true, credit: true, account: { select: { code: true } } } } },
    });
    const net = new Map<string, number>();
    for (const e of entries) for (const l of e.lines) net.set(l.account.code, (net.get(l.account.code) ?? 0) + Number(l.debit) - Number(l.credit));
    const reversal = [...net].filter(([, v]) => Math.abs(v) >= 0.005)
      .map(([accountCode, v]) => ({ accountCode, debit: v < 0 ? round(-v) : 0, credit: v > 0 ? round(v) : 0, agencyId: before.agencyId }));
    const base = { companyId, journalCode: "VE", reference: before.reference, sourceType: "invoice", sourceId: id, agencyId: before.agencyId, createdById: userId };
    if (reversal.length) {
      await postJournalEntry(tx, { ...base, entryDate: before.issueDate, label: `Correction ${before.reference} — annulation`, lines: reversal });
    }
    const customer = await tx.customer.findFirstOrThrow({ where: { id: input.customerId, companyId } });
    const { customerCode, revenueCode, vatCode, centimesCode } = await resolveSalesAccounts(tx, companyId);
    await postJournalEntry(tx, {
      ...base, entryDate: input.date, label: `Facture ${before.reference} corrigée — ${customer.name}`,
      lines: [
        { accountCode: await auxAccountCode(tx, companyId, "customer", customer.id, customerCode), debit: total, agencyId: before.agencyId },
        { accountCode: revenueCode, credit: input.totals.subtotal, agencyId: before.agencyId },
        ...(input.totals.taxTotal > 0 ? [{ accountCode: vatCode, credit: input.totals.taxTotal, agencyId: before.agencyId }] : []),
        ...(input.totals.centimes > 0 ? [{ accountCode: centimesCode, credit: input.totals.centimes, agencyId: before.agencyId }] : []),
      ],
    });

    await logAudit({
      companyId, userId, agencyId: before.agencyId, action: "update", entity: "sales_document", entityId: id,
      detail: `Facture validée ${before.reference} corrigée : ${dayOf(before.issueDate)} / ${Number(before.total)} FCFA → ${dayOf(input.date)} / ${total} FCFA`,
    }, tx);
  }, { timeout: 30_000 });

  if (counter && total > paid + 0.005) {
    await settleCounterInvoice({ companyId, agencyId: before.agencyId, userId, remiseLimitPct: null }, id);
  }
  return `Facture ${before.reference} modifiée.`;
}

/** Remet en stock ce que la facture avait sorti, puis sort les nouvelles quantités. */
export async function moveStock(
  tx: Prisma.TransactionClient,
  p: { companyId: string; agencyId: string; reference: string; date: Date; oldDate: Date; lines: Lines; userId: string | null },
) {
  const moves = await tx.stockMovement.findMany({
    where: { companyId: p.companyId, agencyId: p.agencyId, reference: p.reference },
    select: { itemId: true, direction: true, quantity: true, unitCost: true, createdAt: true },
    orderBy: { createdAt: "asc" },
  });
  const out = new Map<string, { qty: number; cost: Prisma.Decimal | null; at: Date }>();
  for (const m of moves) {
    const e = out.get(m.itemId) ?? { qty: 0, cost: null, at: m.createdAt };
    e.qty += (m.direction === "OUT" ? 1 : -1) * Number(m.quantity);
    if (m.direction === "OUT") { e.cost = m.unitCost; e.at = m.createdAt; }
    out.set(m.itemId, e);
  }
  const move = async (itemId: string, direction: "IN" | "OUT", quantity: number, unitCost: Prisma.Decimal | null, at: Date) => {
    await tx.stockLevel.upsert({
      where: { agencyId_itemId: { agencyId: p.agencyId, itemId } },
      create: { agencyId: p.agencyId, itemId, quantity: direction === "IN" ? quantity : -quantity },
      update: { quantity: { increment: direction === "IN" ? quantity : -quantity } },
    });
    await tx.stockMovement.create({
      data: { companyId: p.companyId, agencyId: p.agencyId, itemId, direction, quantity, unitCost, reason: "sale", reference: p.reference, createdById: p.userId, createdAt: at },
    });
  };

  for (const [itemId, e] of out) if (e.qty > 0.0005) await move(itemId, "IN", e.qty, e.cost, e.at);

  const sameDay = dayOf(p.date) === dayOf(p.oldDate);
  for (const line of p.lines) {
    const qty = Number(line.quantity);
    if (!line.itemId || qty <= 0) continue;
    const item = await tx.item.findFirst({ where: { id: line.itemId, companyId: p.companyId } });
    if (!item) throw new Error(`Article introuvable sur la ligne « ${line.description} ».`);
    if (isService(item.type)) continue;
    const level = await tx.stockLevel.findUnique({ where: { agencyId_itemId: { agencyId: p.agencyId, itemId: item.id } } });
    if (Number(level?.quantity ?? 0) < qty) throw new Error(`Stock insuffisant pour ${item.name} (${Number(level?.quantity ?? 0)} < ${qty}).`);
    const previous = out.get(item.id);
    const at = sameDay && previous ? previous.at : dayOf(p.date) === dayOf(new Date()) ? new Date() : new Date(`${dayOf(p.date)}T12:00:00.000Z`);
    await move(item.id, "OUT", qty, previous?.cost ?? item.purchasePrice, at);
  }
}
