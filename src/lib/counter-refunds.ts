// Remboursement en espèces des retours clients.
//
// Client comptoir : la vente est encaissée dès sa validation, son retour ressort
// donc de la caisse EN TOTALITÉ. Client en compte : la somme rendue est saisie,
// au plus ce qu'il a réellement payé sur la facture ; le reste de l'avoir diminue
// sa dette. Sortie de la session de caisse, écriture CA 411 / 571 et règlement
// client négatif (les encaissements sont ainsi nets des retours).

import { DocType, DocStatus, SessionStatus, type Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { lockRow } from "@/lib/row-lock";
import { payingCashSession } from "@/lib/cash";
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
  /** Somme à rendre (comptoir) ou maximum que l'on peut rendre (client en compte). */
  amount: number;
  counter: boolean;
  /** Suivi du retour : montant de l'avoir, déjà rendu en espèces, déduit de la dette. */
  total: number;
  refunded: number;
  deducted: number;
}

const round = (n: number) => Math.round(n * 100) / 100;

/** Avoirs validés pour lesquels de l'argent peut encore être rendu. */
export async function listPendingRefunds(
  companyId: string,
  agencyIds: string[],
  db: Prisma.TransactionClient | typeof prisma = prisma,
): Promise<PendingRefund[]> {
  const notes = await db.salesDocument.findMany({
    where: {
      companyId,
      agencyId: { in: agencyIds },
      type: DocType.CREDIT_NOTE,
      status: { in: [DocStatus.VALIDATED, DocStatus.PARTIALLY_PAID] },
    },
    select: {
      id: true, reference: true, parentId: true, agencyId: true, issueDate: true, total: true, paidAmount: true,
      customer: { select: { code: true, name: true } },
    },
    orderBy: { issueDate: "asc" },
  });
  if (!notes.length) return [];
  const parentIds = [...new Set(notes.flatMap((n) => (n.parentId ? [n.parentId] : [])))];
  const [parents, applied, paid, siblings, buyers] = await Promise.all([
    db.salesDocument.findMany({ where: { companyId, id: { in: parentIds } }, select: { id: true, reference: true } }),
    // Part de l'avoir déjà imputée sur une facture restée impayée.
    db.customerPayment.findMany({
      where: { companyId, method: "avoir", reference: { in: notes.map((n) => n.reference) } },
      select: { reference: true, amount: true },
    }),
    // Argent réellement versé par le client sur les factures d'origine.
    db.customerPayment.groupBy({ by: ["documentId"], where: { companyId, documentId: { in: parentIds }, method: { not: "avoir" } }, _sum: { amount: true } }),
    // Argent déjà rendu sur les autres retours de ces mêmes factures.
    db.salesDocument.groupBy({ by: ["parentId"], where: { companyId, parentId: { in: parentIds }, type: DocType.CREDIT_NOTE }, _sum: { paidAmount: true } }),
    documentBuyerMap([...notes.map((n) => n.id), ...parentIds]),
  ]);
  const parentRef = new Map(parents.map((p) => [p.id, p.reference]));
  const paidOn = new Map(paid.map((p) => [p.documentId, Number(p._sum.amount ?? 0)]));
  const refundedOn = new Map(siblings.map((p) => [p.parentId, Number(p._sum.paidAmount ?? 0)]));
  return notes
    .map((n) => {
      const counter = n.customer.code === COUNTER_CUSTOMER_CODE;
      const left = Number(n.total) - Number(n.paidAmount);
      const used = applied.filter((a) => a.reference === n.reference).reduce((s, a) => s + Number(a.amount), 0);
      const amount = counter
        ? left - used
        : Math.min(left, (paidOn.get(n.parentId) ?? 0) - (refundedOn.get(n.parentId) ?? 0));
      return {
        id: n.id,
        reference: n.reference,
        invoiceReference: n.parentId ? parentRef.get(n.parentId) ?? null : null,
        buyer: counter
          ? (buyers.get(n.id) ?? (n.parentId ? buyers.get(n.parentId) : undefined))?.name ?? "Client comptoir"
          : n.customer.name,
        agencyId: n.agencyId,
        date: n.issueDate.toISOString().slice(0, 10),
        amount: round(amount),
        counter,
        total: Number(n.total),
        refunded: Number(n.paidAmount),
        deducted: round(used),
      };
    })
    .filter((r) => r.amount > 0.005);
}

/** Rend les espèces d'un retour : caisse choisie, sinon une caisse ouverte de l'agence. */
export async function refundCounterReturn(
  ctx: { companyId: string; agencyIds: string[]; userId?: string | null },
  input: { creditNoteId: string; sessionId?: string; amount?: number },
) {
  return prisma.$transaction(async (tx) => {
    const origin = await tx.salesDocument.findFirst({
      where: { id: input.creditNoteId, companyId: ctx.companyId },
      select: { parentId: true },
    });
    // Verrou : deux retours d'une même facture ne se remboursent pas en même temps.
    await lockRow(tx, "sales_documents", origin?.parentId ?? input.creditNoteId);
    const due = (await listPendingRefunds(ctx.companyId, ctx.agencyIds, tx)).find((r) => r.id === input.creditNoteId);
    if (!due) throw new Error("Ce retour n'est plus à rembourser.");
    const value = due.counter ? due.amount : round(input.amount ?? due.amount);
    if (!(value > 0)) throw new Error("Saisissez la somme à rendre.");
    if (value > due.amount + 0.005) throw new Error(`Au plus ${due.amount} FCFA peuvent être rendus sur ce retour.`);
    const sessionId = input.sessionId ?? await payingCashSession(tx, due.agencyId, ctx.userId, value);
    await lockRow(tx, "cash_sessions", sessionId);

    const session = await tx.cashSession.findFirst({
      where: { id: sessionId },
      include: { register: true, movements: { select: { direction: true, amount: true } } },
    });
    if (!session || session.register.agencyId !== due.agencyId) throw new Error("Choisissez une caisse de l'agence du retour.");
    if (session.status !== SessionStatus.OPEN) throw new Error("Session déjà clôturée.");
    const balance = session.movements.reduce((s, m) => s + (m.direction === "IN" ? 1 : -1) * Number(m.amount), Number(session.openingAmount));
    if (value > balance + 0.005) throw new Error(`Solde de caisse insuffisant (${round(balance)} FCFA).`);

    const note = await tx.salesDocument.findFirstOrThrow({
      where: { id: due.id, companyId: ctx.companyId },
      select: { id: true, customerId: true, paidAmount: true, total: true, parentId: true },
    });
    // Ce qui dépasse le solde libre de l'avoir avait été déduit de la facture : on le reprend.
    const applications = await tx.customerPayment.findMany({
      where: { companyId: ctx.companyId, method: "avoir", reference: due.reference },
    });
    const used = applications.reduce((s, a) => s + Number(a.amount), 0);
    let excess = round(value - Math.max(0, Number(note.total) - Number(note.paidAmount) - used));
    for (const a of applications) {
      if (excess <= 0.005 || !note.parentId) break;
      const take = Math.min(excess, Number(a.amount));
      if (take >= Number(a.amount) - 0.005) await tx.customerPayment.delete({ where: { id: a.id } });
      else await tx.customerPayment.update({ where: { id: a.id }, data: { amount: { decrement: take } } });
      const parent = await tx.salesDocument.findUniqueOrThrow({ where: { id: note.parentId }, select: { paidAmount: true, total: true } });
      const paidAmount = round(Number(parent.paidAmount) - take);
      const status = paidAmount >= Number(parent.total) - 0.005 ? DocStatus.PAID : paidAmount > 0.005 ? DocStatus.PARTIALLY_PAID : DocStatus.VALIDATED;
      await tx.salesDocument.update({ where: { id: note.parentId }, data: { paidAmount, status } });
      excess = round(excess - take);
    }

    // Verrou contre un double remboursement : le montant déjà rendu ne doit pas avoir changé.
    const locked = await tx.salesDocument.updateMany({
      where: { id: note.id, paidAmount: note.paidAmount },
      data: { paidAmount: { increment: value } },
    });
    if (locked.count !== 1) throw new Error("Ce retour vient d'être remboursé.");

    const rest = round(due.amount - value);
    const label = `Remboursement retour ${due.reference} — ${due.buyer}${rest > 0 ? ` (reste ${rest} FCFA)` : ""}`.slice(0, 190);
    const payment = await tx.customerPayment.create({
      data: {
        companyId: ctx.companyId,
        agencyId: due.agencyId,
        customerId: note.customerId,
        documentId: note.id,
        method: "cash",
        amount: -value,
        reference: `Remboursement ${due.reference}`,
        paidAt: new Date(),
        createdById: ctx.userId ?? null,
      },
    });
    await tx.cashMovement.create({
      data: {
        sessionId: session.id,
        direction: "OUT",
        amount: value,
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
        { accountCode: customerCode, debit: value, agencyId: due.agencyId },
        { accountCode: cashCode, credit: value, agencyId: due.agencyId },
      ],
    });
    await logAudit({
      companyId: ctx.companyId,
      userId: ctx.userId ?? null,
      agencyId: due.agencyId,
      action: "create",
      entity: "customer_payment",
      entityId: payment.id,
      detail: `${label} — ${value} FCFA`,
    }, tx);
    return { amount: value, reference: due.reference };
  });
}

/**
 * Client comptoir : le retour n'est validé que si la caisse peut rendre toute la
 * somme — le stock et la caisse restent ainsi en cohérence.
 */
export async function assertCounterRefundable(
  ctx: { companyId: string; agencyId: string; userId?: string | null },
  documentId: string,
) {
  const note = await prisma.salesDocument.findFirst({
    where: { id: documentId, companyId: ctx.companyId, type: DocType.CREDIT_NOTE, status: DocStatus.DRAFT, customer: { code: COUNTER_CUSTOMER_CODE } },
    select: { total: true, parentId: true },
  });
  if (!note) return;
  const parent = note.parentId
    ? await prisma.salesDocument.findFirst({ where: { id: note.parentId, companyId: ctx.companyId }, select: { total: true, paidAmount: true } })
    : null;
  const unpaid = parent ? Math.max(0, Number(parent.total) - Number(parent.paidAmount)) : 0;
  const value = round(Number(note.total) - unpaid);
  if (value <= 0.005) return;
  try {
    await payingCashSession(prisma, ctx.agencyId, ctx.userId, value);
  } catch (e) {
    throw new Error(`Retour non validé : ${value} FCFA doivent sortir de la caisse. ${e instanceof Error ? e.message : ""}`);
  }
}

/**
 * Client comptoir : l'argent sort de la caisse dès la validation de l'avoir, quel
 * que soit l'écran qui le valide.
 */
export async function settleCounterReturn(
  ctx: { companyId: string; agencyId: string; userId?: string | null },
  documentId: string,
): Promise<{ refunded?: number; refundError?: string }> {
  const scope = { companyId: ctx.companyId, agencyIds: [ctx.agencyId], userId: ctx.userId };
  try {
    const due = (await listPendingRefunds(scope.companyId, scope.agencyIds)).find((r) => r.id === documentId);
    if (!due?.counter) return {};
    return { refunded: (await refundCounterReturn(scope, { creditNoteId: documentId })).amount };
  } catch (e) {
    return { refundError: e instanceof Error ? e.message : "Erreur." };
  }
}

// Depuis cette date le comptoir est remboursé d'office ; les retours antérieurs,
// dont l'argent a pu être sorti à la main, restent à confirmer un par un.
const AUTOMATIC_SINCE = "2026-12-27";

/** Rembourse les retours comptoir restés en attente : à appeler avant toute lecture des mouvements de caisse. */
export async function settleWaitingCounterReturns(ctx: { companyId: string; agencyIds: string[]; userId?: string | null }) {
  const waiting = (await listPendingRefunds(ctx.companyId, ctx.agencyIds)).filter((r) => r.counter && r.date >= AUTOMATIC_SINCE);
  for (const r of waiting) {
    // Caisse fermée ou insuffisante : le retour reste affiché « à rembourser ».
    await refundCounterReturn(ctx, { creditNoteId: r.id }).catch((e) => {
      console.error(`[RETOUR] ${r.reference} non remboursé : ${e instanceof Error ? e.message : e}`);
    });
  }
}
