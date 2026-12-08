// Remboursement des retours du client comptoir.
//
// La vente au comptoir est encaissée dès sa validation ; son retour doit donc
// ressortir de la caisse. L'avoir validé reste « à rembourser » jusqu'au
// décaissement : sortie de la session de caisse, écriture CA 411 / 571 et
// règlement client négatif (les encaissements sont ainsi nets des retours).

import { DocType, DocStatus, SessionStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { logAudit } from "@/lib/audit";
import { postJournalEntry } from "@/lib/accounting";
import { accountUsedBySource, auxAccountCode } from "@/lib/tiers-accounts";
import { documentBuyerMap } from "@/lib/counter-buyers";
import { COUNTER_CUSTOMER_CODE, resolveSalesAccounts } from "@/lib/sales";

export interface PendingRefund {
  id: string;
  reference: string;
  invoiceReference: string | null;
  buyer: string;
  agencyId: string;
  date: string;
  amount: number;
}

const round = (n: number) => Math.round(n * 100) / 100;

/** Avoirs comptoir validés dont l'argent n'a pas encore été rendu. */
export async function listPendingRefunds(companyId: string, agencyIds: string[]): Promise<PendingRefund[]> {
  const notes = await prisma.salesDocument.findMany({
    where: {
      companyId,
      agencyId: { in: agencyIds },
      type: DocType.CREDIT_NOTE,
      status: { in: [DocStatus.VALIDATED, DocStatus.PARTIALLY_PAID] },
      customer: { code: COUNTER_CUSTOMER_CODE },
    },
    select: { id: true, reference: true, parentId: true, agencyId: true, issueDate: true, total: true, paidAmount: true },
    orderBy: { issueDate: "asc" },
  });
  if (!notes.length) return [];
  const parentIds = notes.flatMap((n) => (n.parentId ? [n.parentId] : []));
  const [parents, applied, buyers] = await Promise.all([
    prisma.salesDocument.findMany({ where: { companyId, id: { in: parentIds } }, select: { id: true, reference: true } }),
    // Part de l'avoir déjà imputée sur une facture restée impayée.
    prisma.customerPayment.findMany({
      where: { companyId, method: "avoir", reference: { in: notes.map((n) => n.reference) } },
      select: { reference: true, amount: true },
    }),
    documentBuyerMap([...notes.map((n) => n.id), ...parentIds]),
  ]);
  const parentRef = new Map(parents.map((p) => [p.id, p.reference]));
  return notes
    .map((n) => {
      const used = applied.filter((a) => a.reference === n.reference).reduce((s, a) => s + Number(a.amount), 0);
      return {
        id: n.id,
        reference: n.reference,
        invoiceReference: n.parentId ? parentRef.get(n.parentId) ?? null : null,
        buyer: (buyers.get(n.id) ?? (n.parentId ? buyers.get(n.parentId) : undefined))?.name ?? "Client comptoir",
        agencyId: n.agencyId,
        date: n.issueDate.toISOString().slice(0, 10),
        amount: round(Number(n.total) - used - Number(n.paidAmount)),
      };
    })
    .filter((r) => r.amount > 0.005);
}

/** Rend les espèces d'un retour comptoir depuis la session de caisse choisie. */
export async function refundCounterReturn(
  ctx: { companyId: string; agencyIds: string[]; userId?: string | null },
  input: { creditNoteId: string; sessionId: string },
) {
  const due = (await listPendingRefunds(ctx.companyId, ctx.agencyIds)).find((r) => r.id === input.creditNoteId);
  if (!due) throw new Error("Ce retour n'est plus à rembourser.");

  return prisma.$transaction(async (tx) => {
    const session = await tx.cashSession.findFirst({
      where: { id: input.sessionId },
      include: { register: true, movements: { select: { direction: true, amount: true } } },
    });
    if (!session || session.register.agencyId !== due.agencyId) throw new Error("Choisissez une caisse de l'agence du retour.");
    if (session.status !== SessionStatus.OPEN) throw new Error("Session déjà clôturée.");
    const balance = session.movements.reduce((s, m) => s + (m.direction === "IN" ? 1 : -1) * Number(m.amount), Number(session.openingAmount));
    if (due.amount > balance + 0.005) throw new Error(`Solde de caisse insuffisant (${round(balance)} FCFA).`);

    const note = await tx.salesDocument.findFirstOrThrow({
      where: { id: due.id, companyId: ctx.companyId },
      select: { id: true, customerId: true, paidAmount: true },
    });
    // Verrou contre un double remboursement : le montant déjà rendu ne doit pas avoir changé.
    const locked = await tx.salesDocument.updateMany({
      where: { id: note.id, paidAmount: note.paidAmount },
      data: { paidAmount: { increment: due.amount } },
    });
    if (locked.count !== 1) throw new Error("Ce retour vient d'être remboursé.");

    const label = `Remboursement retour ${due.reference} — ${due.buyer}`.slice(0, 190);
    const payment = await tx.customerPayment.create({
      data: {
        companyId: ctx.companyId,
        agencyId: due.agencyId,
        customerId: note.customerId,
        documentId: note.id,
        method: "cash",
        amount: -due.amount,
        reference: `Remboursement ${due.reference}`,
        paidAt: new Date(),
        createdById: ctx.userId ?? null,
      },
    });
    await tx.cashMovement.create({
      data: {
        sessionId: session.id,
        direction: "OUT",
        amount: due.amount,
        reason: label,
        reference: due.reference,
        createdById: ctx.userId ?? null,
      },
    });

    const { customerCode: collective } = await resolveSalesAccounts(tx, ctx.companyId);
    const customerCode = (await accountUsedBySource(tx, ctx.companyId, "credit_note", note.id, collective))
      ?? await auxAccountCode(tx, ctx.companyId, "customer", note.customerId, collective);
    const setting = await tx.companySetting.findFirst({ where: { companyId: ctx.companyId, key: "account.sales.cash" }, select: { value: true } });
    const cashCode = typeof setting?.value === "string" && setting.value.trim() ? setting.value.trim() : "571";
    await postJournalEntry(tx, {
      companyId: ctx.companyId,
      journalCode: "CA",
      reference: due.reference,
      label,
      sourceType: "payment",
      sourceId: payment.id,
      agencyId: due.agencyId,
      createdById: ctx.userId ?? null,
      lines: [
        { accountCode: customerCode, debit: due.amount, agencyId: due.agencyId },
        { accountCode: cashCode, credit: due.amount, agencyId: due.agencyId },
      ],
    });
    await logAudit({
      companyId: ctx.companyId,
      userId: ctx.userId ?? null,
      agencyId: due.agencyId,
      action: "create",
      entity: "customer_payment",
      entityId: payment.id,
      detail: `${label} — ${due.amount} FCFA`,
    }, tx);
    return { amount: due.amount, reference: due.reference };
  });
}
