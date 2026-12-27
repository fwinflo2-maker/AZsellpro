// Corrections réservées à l'administrateur, date comprise : mouvements de caisse,
// règlements, factures et commandes fournisseurs. Une écriture comptable n'est
// jamais effacée : elle est contre-passée puis repassée corrigée.

import { assertPurchaseLines } from "@/lib/item-rules";
import { DocStatus, PurchaseStatus, type Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { assertCheckNotDeposited } from "@/lib/check-deposits";
import { paymentBankAccountId, syncPaymentBank, untrackedBankPayment } from "@/lib/bank-payments";
import { logAudit } from "@/lib/audit";
import { postJournalEntry, type EntryLineInput } from "@/lib/accounting";
import { auxAccountCode } from "@/lib/tiers-accounts";
import { ensureAccount, recordCashPayout, recordCashReceipt } from "@/lib/cash";
import { cleanParty, counterpartChoices, partyKey, resolveCounterpart } from "@/lib/cash-accounts";
import { resolvePurchaseAccounts } from "@/lib/purchases";
import { canEditValidated } from "@/lib/admin-invoice-edit";
import { scopeAgencyIds, type SessionContext } from "@/lib/session";
import type { RecordDef, RecordValues } from "@/lib/record-edit";

type Tx = Prisma.TransactionClient;

const round = (n: number) => Math.round(n * 100) / 100;
const dayOf = (d: Date) => d.toISOString().slice(0, 10);
const text = (v: RecordValues, k: string) => String(v[k] ?? "").trim();
const money = (v: RecordValues, k: string, label: string, zero = false) => {
  const n = round(Number(text(v, k).replace(",", ".")));
  if (!(zero ? n >= 0 : n > 0)) throw new Error(`${label} invalide.`);
  return n;
};
/** Date choisie à l'écran : l'heure d'origine est gardée si le jour ne change pas. */
export function chosenDate(value: string, old: Date): Date {
  if (value === dayOf(old)) return old;
  const d = new Date(`${value}T12:00:00.000Z`);
  if (!value || Number.isNaN(d.getTime())) throw new Error("Date invalide.");
  if (value > dayOf(new Date())) throw new Error("La date ne peut pas être dans le futur.");
  return d;
}
const adminOnly = (ctx: SessionContext) => {
  if (!canEditValidated(ctx)) throw new Error("Seul l'administrateur peut corriger une opération enregistrée.");
};
const userOf = (ctx: SessionContext) => ctx.dbUser?.id ?? null;

/** Montant net (débit − crédit) par compte de ce qui est comptabilisé pour une pièce. */
export async function posted(tx: Tx, companyId: string, sourceType: string | string[], sourceId: string) {
  const entries = await tx.journalEntry.findMany({
    where: { companyId, sourceType: { in: [sourceType].flat() }, sourceId },
    orderBy: { createdAt: "asc" },
    select: { entryDate: true, sourceType: true, label: true, reference: true, journal: { select: { code: true } }, lines: { select: { debit: true, credit: true, account: { select: { code: true } } } } },
  });
  const net = new Map<string, number>();
  for (const e of entries) for (const l of e.lines) net.set(l.account.code, round((net.get(l.account.code) ?? 0) + Number(l.debit) - Number(l.credit)));
  return { net, last: entries.at(-1) ?? null };
}

/** Contre-passe le net d'une pièce à sa date, puis passe les nouvelles lignes. */
async function repost(
  tx: Tx,
  p: { companyId: string; agencyId: string; userId: string | null; sourceType: string; sourceId: string; journalCode: string; reference: string | null; label: string; net: Map<string, number>; oldDate: Date; date: Date; lines: EntryLineInput[] },
) {
  const base = { companyId: p.companyId, agencyId: p.agencyId, createdById: p.userId, sourceType: p.sourceType, sourceId: p.sourceId, reference: p.reference };
  const reversal = [...p.net].filter(([, v]) => Math.abs(v) >= 0.005)
    .map(([accountCode, v]) => ({ accountCode, debit: v < 0 ? -v : 0, credit: v > 0 ? v : 0 }));
  const oldJournal = (await posted(tx, p.companyId, p.sourceType, p.sourceId)).last?.journal.code ?? p.journalCode;
  if (reversal.length) await postJournalEntry(tx, { ...base, journalCode: oldJournal, entryDate: p.oldDate, label: `Correction — annulation ${p.label}`.slice(0, 190), lines: reversal });
  await postJournalEntry(tx, { ...base, journalCode: p.journalCode, entryDate: p.date, label: p.label.slice(0, 190), lines: p.lines });
}

async function cashAccount(tx: Tx, companyId: string) {
  const s = await tx.companySetting.findFirst({ where: { companyId, key: "account.sales.cash" }, select: { value: true } });
  return typeof s?.value === "string" && s.value.trim() ? s.value.trim() : "571";
}

/** Session déjà clôturée : le théorique change, l'écart est recomptabilisé. */
export async function adjustClosedSession(tx: Tx, p: { companyId: string; userId: string | null }, sessionId: string, delta: number) {
  if (Math.abs(delta) < 0.005) return;
  const s = await tx.cashSession.findUnique({ where: { id: sessionId }, include: { register: true } });
  if (!s || s.status !== "CLOSED") return;
  await tx.cashSession.update({ where: { id: s.id }, data: { theoreticalAmount: { increment: delta }, variance: { decrement: delta } } });
  const short = delta > 0;
  const account = short ? { code: "658", label: "Charges diverses" } : { code: "758", label: "Produits divers" };
  await ensureAccount(tx, p.companyId, account.code, account.label);
  const cash = await cashAccount(tx, p.companyId);
  const amount = Math.abs(round(delta));
  await postJournalEntry(tx, {
    companyId: p.companyId, journalCode: "CA", entryDate: s.closedAt ?? new Date(), sourceType: "cash_variance", sourceId: s.id,
    agencyId: s.register.agencyId, createdById: p.userId, label: `Écart de caisse corrigé — ${s.register.name}`.slice(0, 190),
    lines: short
      ? [{ accountCode: account.code, debit: amount }, { accountCode: cash, credit: amount }]
      : [{ accountCode: cash, debit: amount }, { accountCode: account.code, credit: amount }],
  });
}

// ─── Mouvement de caisse manuel ──────────────────────────────────────────────

async function cashMovement(ctx: SessionContext, id: string) {
  adminOnly(ctx);
  const m = await prisma.cashMovement.findFirst({
    where: { id, session: { register: { agency: { companyId: ctx.companyId!, id: { in: scopeAgencyIds(ctx) } } } } },
    include: { session: { include: { register: true } } },
  });
  if (!m) throw new Error("Mouvement introuvable.");
  const entry = await posted(prisma, ctx.companyId!, ["cash_expense", "cash_receipt"], m.id);
  if (!entry.last) throw new Error("Ce mouvement vient d'une autre opération : modifiez le règlement (Ventes → Règlement client), ou annulez le versement.");
  return { m, entry };
}

export const cashMovementDef: RecordDef = {
  async load(ctx, id) {
    const { m, entry } = await cashMovement(ctx, id);
    const out = m.direction === "OUT";
    const cash = await cashAccount(prisma, ctx.companyId!);
    const current = [...entry.net].find(([code, v]) => code !== cash && Math.abs(v) >= 0.005)?.[0] ?? "";
    const list = await counterpartChoices(ctx.companyId!, out ? "OUT" : "IN");
    const stored = out ? await prisma.companySetting.findFirst({ where: { companyId: ctx.companyId!, key: partyKey(m.id) }, select: { value: true } }) : null;
    const party = stored?.value as { name?: string; phone?: string } | null | undefined;
    return {
      title: `${out ? "Décaissement" : "Encaissement"} — ${m.session.register.name}`,
      hint: "La date, le montant, le motif et le compte sont corrigés en comptabilité.",
      canEdit: true,
      canDelete: true,
      fields: [
        { name: "date", label: "Date", type: "date", value: dayOf(m.createdAt), required: true },
        { name: "amount", label: "Montant (FCFA)", type: "number", value: String(Number(m.amount)), required: true },
        { name: "reason", label: "Motif", type: "text", value: m.reason ?? "", required: true },
        ...(out ? [
          { name: "partyName", label: "Nom et prénom du bénéficiaire", type: "text" as const, value: party?.name ?? "" },
          { name: "partyPhone", label: "Numéro de téléphone", type: "text" as const, value: party?.phone ?? "" },
        ] : []),
        {
          name: "account", label: "Compte SYSCOHADA", type: "select", value: current, suggest: { from: "reason", out },
          options: [...(list.some((a) => a.code === current) ? [] : [{ value: current, label: current }]), ...list.map((a) => ({ value: a.code, label: `${a.code} — ${a.label}` }))],
        },
      ],
    };
  },
  async save(ctx, id, v) {
    const { m, entry } = await cashMovement(ctx, id);
    const companyId = ctx.companyId!;
    const userId = userOf(ctx);
    const out = m.direction === "OUT";
    const amount = money(v, "amount", "Montant");
    const reason = text(v, "reason");
    if (!reason) throw new Error("Le motif est obligatoire.");
    const date = chosenDate(text(v, "date"), m.createdAt);
    const code = text(v, "account");
    const account = await resolveCounterpart(companyId, code, out);
    const delta = round((out ? -1 : 1) * (amount - Number(m.amount)));
    await prisma.$transaction(async (tx) => {
      if (account) await ensureAccount(tx, companyId, account.code, account.label);
      const cash = await cashAccount(tx, companyId);
      await tx.cashMovement.update({ where: { id: m.id }, data: { amount, reason, createdAt: date, reference: `Cpte ${code}` } });
      await repost(tx, {
        companyId, agencyId: m.session.register.agencyId, userId, sourceType: entry.last!.sourceType!, sourceId: m.id, journalCode: "CA",
        reference: `Cpte ${code}`, label: `${out ? "Dépense" : "Recette"} caisse — ${reason}`, net: entry.net, oldDate: entry.last!.entryDate, date,
        lines: [{ accountCode: out ? code : cash, debit: amount }, { accountCode: out ? cash : code, credit: amount }],
      });
      await adjustClosedSession(tx, { companyId, userId }, m.sessionId, delta);
      if (out) {
        const party = cleanParty(text(v, "partyName"), text(v, "partyPhone"));
        await tx.companySetting.upsert({
          where: { companyId_key: { companyId, key: partyKey(m.id) } },
          create: { companyId, key: partyKey(m.id), value: party },
          update: { value: party },
        });
      }
      await logAudit({
        companyId, userId, agencyId: m.session.register.agencyId, action: "update", entity: "cash_movement", entityId: m.id,
        detail: `Mouvement corrigé : ${dayOf(m.createdAt)} / ${Number(m.amount)} FCFA → ${dayOf(date)} / ${amount} FCFA — ${reason}`,
      }, tx);
    }, { timeout: 30_000 });
    return "Mouvement de caisse modifié.";
  },
  remove: async (ctx, id) => (await import("@/lib/god-cancel")).removeCashMovement(ctx, id),
};

// ─── Règlements ──────────────────────────────────────────────────────────────

const METHODS = [
  { value: "cash", label: "Espèces" },
  { value: "bank", label: "Virement bancaire" },
  { value: "mobile_money", label: "Mobile Money" },
  { value: "check", label: "Chèque" },
];

async function moneyAccount(tx: Tx, companyId: string, method: string, received: boolean) {
  const has = (code: string) => tx.account.findFirst({ where: { companyId, code, isActive: true }, select: { id: true } });
  if (method === "cash") return cashAccount(tx, companyId);
  if (method === "mobile_money") return (await has("552")) ? "552" : "521";
  if (method === "check" && received) return (await has("513")) ? "513" : "511";
  return "521";
}

async function bankField(companyId: string, paymentId: string) {
  const banks = await prisma.bankAccount.findMany({ where: { companyId, isActive: true }, select: { id: true, name: true }, orderBy: { name: "asc" } });
  if (banks.length < 2) return [];
  const value = (await paymentBankAccountId(prisma, companyId, paymentId)) ?? "";
  return [{
    name: "bankAccountId", label: "Compte bancaire (si le règlement passe par la banque)", type: "select" as const, value,
    options: [{ value: "", label: "— Par défaut —" }, ...banks.map((b) => ({ value: b.id, label: b.name }))],
  }];
}

function paymentFields(p: { paidAt: Date; amount: Prisma.Decimal; method: string; reference: string | null }) {
  return [
    { name: "date", label: "Date", type: "date" as const, value: dayOf(p.paidAt), required: true },
    { name: "amount", label: "Montant (FCFA)", type: "number" as const, value: String(Number(p.amount)), required: true },
    { name: "method", label: "Mode de paiement", type: "select" as const, value: p.method, options: METHODS },
    { name: "reference", label: "Référence de la pièce", type: "text" as const, value: p.reference ?? "" },
  ];
}

function readPayment(v: RecordValues, old: Date) {
  const method = text(v, "method");
  if (!METHODS.some((m) => m.value === method)) throw new Error("Mode de paiement invalide.");
  return { method, amount: money(v, "amount", "Montant"), date: chosenDate(text(v, "date"), old), reference: text(v, "reference") || null };
}

async function customerPayment(ctx: SessionContext, id: string) {
  adminOnly(ctx);
  const p = await prisma.customerPayment.findFirst({
    where: { id, companyId: ctx.companyId!, agencyId: { in: scopeAgencyIds(ctx) } },
    include: { customer: true, document: true },
  });
  if (!p) throw new Error("Règlement introuvable.");
  if (Number(p.amount) <= 0) throw new Error("Un remboursement client ne se modifie pas.");
  return p;
}

/** Le mouvement de caisse créé avec un règlement espèces. */
export async function receiptMovement(tx: Tx, p: { agencyId: string; amount: Prisma.Decimal; paidAt: Date; document: { reference: string } | null }) {
  const rows = await tx.cashMovement.findMany({
    where: { direction: "IN", amount: p.amount, session: { register: { agencyId: p.agencyId } }, reason: { startsWith: "Encaissement" } },
    select: { id: true, sessionId: true, createdAt: true, reason: true },
  });
  const near = rows.filter((m) => Math.abs(m.createdAt.getTime() - p.paidAt.getTime()) < 120_000 || (p.document && m.reason?.includes(`(${p.document.reference})`)));
  return near.sort((a, b) => Math.abs(a.createdAt.getTime() - p.paidAt.getTime()) - Math.abs(b.createdAt.getTime() - p.paidAt.getTime()))[0] ?? null;
}

/** La sortie de caisse d'un règlement fournisseur (absente des règlements anciens). */
export async function supplierMovement(tx: Tx, companyId: string, p: { amount: Prisma.Decimal; paidAt: Date; invoice: { reference: string } | null }) {
  const rows = await tx.cashMovement.findMany({
    where: {
      direction: "OUT", amount: p.amount, reason: { startsWith: "Règlement fournisseur" }, reference: p.invoice?.reference ?? null,
      session: { register: { agency: { companyId } } },
    },
    select: { id: true, sessionId: true, createdAt: true },
  });
  const gap = (m: { createdAt: Date }) => Math.abs(m.createdAt.getTime() - p.paidAt.getTime());
  return rows.filter((m) => gap(m) < 120_000).sort((a, b) => gap(a) - gap(b))[0] ?? null;
}

export const customerPaymentDef: RecordDef = {
  async load(ctx, id) {
    const p = await customerPayment(ctx, id);
    return {
      title: `Règlement ${p.customer.name}${p.document ? ` — ${p.document.reference}` : ""}`,
      hint: "La facture, la caisse, la banque et la comptabilité sont mises à jour.",
      canEdit: true,
      canDelete: true,
      fields: [...paymentFields(p), ...(await bankField(ctx.companyId!, p.id))],
    };
  },
  async save(ctx, id, v) {
    const p = await customerPayment(ctx, id);
    const companyId = ctx.companyId!;
    const userId = userOf(ctx);
    const next = readPayment(v, p.paidAt);
    const old = Number(p.amount);
    if (!p.documentId) {
      const { advanceUsed } = await import("@/lib/advances");
      const used = await advanceUsed(companyId, p.id);
      if (next.amount < used - 0.005) throw new Error(`Cette avance a déjà servi ${used} FCFA de marchandise : le montant ne peut pas être inférieur.`);
    }
    await prisma.$transaction(async (tx) => {
      const locked = await tx.customerPayment.updateMany({
        where: { id: p.id, amount: p.amount, method: p.method, paidAt: p.paidAt },
        data: { amount: next.amount, method: next.method, paidAt: next.date, reference: next.reference },
      });
      if (!locked.count) throw new Error("Ce règlement vient d'être modifié : rouvrez-le.");
      await assertCheckNotDeposited(tx, companyId, p.id);

      if (p.documentId) {
        const doc = await tx.salesDocument.findUniqueOrThrow({ where: { id: p.documentId } });
        const paid = round(Number(doc.paidAmount) - old + next.amount);
        if (paid > Number(doc.total) + 0.005) throw new Error(`Montant supérieur au total de la facture (${Number(doc.total)} FCFA).`);
        await tx.salesDocument.update({ where: { id: doc.id }, data: { paidAmount: paid, status: paid >= Number(doc.total) - 0.005 ? DocStatus.PAID : DocStatus.PARTIALLY_PAID } });
      }

      if (p.method === "cash") {
        const m = await receiptMovement(tx, p);
        if (!m) throw new Error("Mouvement de caisse de ce règlement introuvable : correction impossible.");
        if (next.method === "cash") {
          await tx.cashMovement.update({ where: { id: m.id }, data: { amount: next.amount, createdAt: next.date } });
          await adjustClosedSession(tx, { companyId, userId }, m.sessionId, round(next.amount - old));
        } else {
          await tx.cashMovement.delete({ where: { id: m.id } });
          await adjustClosedSession(tx, { companyId, userId }, m.sessionId, -old);
        }
      } else if (next.method === "cash") {
        const m = await recordCashReceipt(tx, { companyId, agencyId: p.agencyId, userId }, {
          amount: next.amount, reference: next.reference ?? p.document?.reference,
          reason: `Encaissement ${p.customer.name}${p.document ? ` (${p.document.reference})` : ""}`,
        });
        await tx.cashMovement.update({ where: { id: m.id }, data: { createdAt: next.date } });
      }

      const historic = await untrackedBankPayment(tx, companyId, "payment", p.id);
      const entry = await posted(tx, companyId, "payment", p.id);
      const tiers = [...entry.net].find(([, n]) => n < -0.005)?.[0];
      const money_ = [...entry.net].find(([, n]) => n > 0.005)?.[0];
      if (!entry.last || !tiers) throw new Error("Écriture du règlement introuvable.");
      const debit = next.method === p.method && money_ ? money_ : await moneyAccount(tx, companyId, next.method, true);
      await repost(tx, {
        companyId, agencyId: p.agencyId, userId, sourceType: "payment", sourceId: p.id, journalCode: next.method === "cash" ? "CA" : "BQ",
        reference: next.reference, label: `Paiement ${p.customer.name}${p.document ? ` (${p.document.reference})` : ""}`,
        net: entry.net, oldDate: entry.last.entryDate, date: next.date,
        lines: [{ accountCode: debit, debit: next.amount }, { accountCode: tiers, credit: next.amount }],
      });
      if (!historic) await syncPaymentBank(tx, {
        companyId, agencyId: p.agencyId, sourceType: "payment", sourceId: p.id, bankAccountId: text(v, "bankAccountId"),
        date: next.date, reference: next.reference ?? p.document?.reference,
        label: `Règlement ${p.customer.name}${p.document ? ` (${p.document.reference})` : ""}`,
      });
      await logAudit({
        companyId, userId, agencyId: p.agencyId, action: "update", entity: "customer_payment", entityId: p.id,
        detail: `Règlement corrigé : ${dayOf(p.paidAt)} / ${old} FCFA → ${dayOf(next.date)} / ${next.amount} FCFA — ${p.customer.name}`,
      }, tx);
    }, { timeout: 30_000 });
    return "Règlement modifié.";
  },
  remove: async (ctx, id) => (await import("@/lib/god-cancel")).removeCustomerPayment(ctx, id),
};

const invoiceStatus = (paid: number, total: number) => (paid >= total - 0.005 ? "PAID" : paid > 0.005 ? "PARTIAL" : "UNPAID");

async function supplierPayment(ctx: SessionContext, id: string) {
  adminOnly(ctx);
  const p = await prisma.supplierPayment.findFirst({
    where: { id, companyId: ctx.companyId!, agencyId: { in: scopeAgencyIds(ctx) } },
    include: { supplier: true, invoice: true },
  });
  if (!p) throw new Error("Règlement introuvable.");
  if (Number(p.amount) <= 0) throw new Error("Un remboursement fournisseur ne se modifie pas.");
  return p;
}

export const supplierPaymentDef: RecordDef = {
  async load(ctx, id) {
    const p = await supplierPayment(ctx, id);
    return {
      title: `Paiement ${p.supplier.name}${p.invoice ? ` — ${p.invoice.reference}` : ""}`,
      hint: "La facture fournisseur, la banque et la comptabilité sont mises à jour.",
      canEdit: true,
      canDelete: true,
      fields: [...paymentFields(p), ...(await bankField(ctx.companyId!, p.id))],
    };
  },
  async save(ctx, id, v) {
    const p = await supplierPayment(ctx, id);
    const companyId = ctx.companyId!;
    const userId = userOf(ctx);
    const next = readPayment(v, p.paidAt);
    const old = Number(p.amount);
    await prisma.$transaction(async (tx) => {
      const locked = await tx.supplierPayment.updateMany({
        where: { id: p.id, amount: p.amount, method: p.method, paidAt: p.paidAt },
        data: { amount: next.amount, method: next.method, paidAt: next.date, reference: next.reference },
      });
      if (!locked.count) throw new Error("Ce paiement vient d'être modifié : rouvrez-le.");

      if (p.method === "cash") {
        const m = await supplierMovement(tx, companyId, p);
        if (m && next.method === "cash") {
          await tx.cashMovement.update({ where: { id: m.id }, data: { amount: next.amount, createdAt: next.date } });
          await adjustClosedSession(tx, { companyId, userId }, m.sessionId, round(old - next.amount));
        } else if (m) {
          await tx.cashMovement.delete({ where: { id: m.id } });
          await adjustClosedSession(tx, { companyId, userId }, m.sessionId, old);
        }
      } else if (next.method === "cash") {
        const m = await recordCashPayout(tx, { agencyId: p.agencyId, userId }, {
          amount: next.amount, reason: `Règlement fournisseur ${p.supplier.name}`, reference: p.invoice?.reference,
        });
        await tx.cashMovement.update({ where: { id: m.id }, data: { createdAt: next.date } });
      }

      if (p.invoiceId) {
        const inv = await tx.supplierInvoice.findUniqueOrThrow({ where: { id: p.invoiceId } });
        const paid = round(Number(inv.paidAmount) - old + next.amount);
        if (paid > Number(inv.total) + 0.005) throw new Error(`Montant supérieur au total de la facture (${Number(inv.total)} FCFA).`);
        await tx.supplierInvoice.update({ where: { id: inv.id }, data: { paidAmount: paid, status: invoiceStatus(paid, Number(inv.total)) } });
      }

      const historic = await untrackedBankPayment(tx, companyId, "supplier_payment", p.id);
      const entry = await posted(tx, companyId, "supplier_payment", p.id);
      const tiers = [...entry.net].find(([, n]) => n > 0.005)?.[0];
      const money_ = [...entry.net].find(([, n]) => n < -0.005)?.[0];
      if (!entry.last || !tiers) throw new Error("Écriture du paiement introuvable.");
      const credit = next.method === p.method && money_ ? money_ : await moneyAccount(tx, companyId, next.method, false);
      await repost(tx, {
        companyId, agencyId: p.agencyId, userId, sourceType: "supplier_payment", sourceId: p.id, journalCode: next.method === "cash" ? "CA" : "BQ",
        reference: next.reference, label: `Paiement fournisseur ${p.supplier.name}${p.invoice ? ` (${p.invoice.reference})` : ""}`,
        net: entry.net, oldDate: entry.last.entryDate, date: next.date,
        lines: [{ accountCode: tiers, debit: next.amount }, { accountCode: credit, credit: next.amount }],
      });
      if (!historic) await syncPaymentBank(tx, {
        companyId, agencyId: p.agencyId, sourceType: "supplier_payment", sourceId: p.id, bankAccountId: text(v, "bankAccountId"),
        date: next.date, reference: next.reference ?? p.invoice?.reference,
        label: `Paiement ${p.supplier.name}${p.invoice ? ` (${p.invoice.reference})` : ""}`,
      });
      await logAudit({
        companyId, userId, agencyId: p.agencyId, action: "update", entity: "supplier_payment", entityId: p.id,
        detail: `Paiement corrigé : ${dayOf(p.paidAt)} / ${old} FCFA → ${dayOf(next.date)} / ${next.amount} FCFA — ${p.supplier.name}`,
      }, tx);
    }, { timeout: 30_000 });
    return "Paiement fournisseur modifié.";
  },
  remove: async (ctx, id) => (await import("@/lib/god-cancel")).removeSupplierPayment(ctx, id),
};

// ─── Facture fournisseur ─────────────────────────────────────────────────────

async function supplierInvoice(ctx: SessionContext, id: string) {
  adminOnly(ctx);
  const inv = await prisma.supplierInvoice.findFirst({
    where: { id, companyId: ctx.companyId!, agencyId: { in: scopeAgencyIds(ctx) } },
    include: { supplier: true },
  });
  if (!inv) throw new Error("Facture introuvable.");
  const entry = await posted(prisma, ctx.companyId!, "supplier_invoice", inv.id);
  const codes = await resolvePurchaseAccounts(prisma, ctx.companyId!);
  const tax = round(entry.net.get(codes.vatCode) ?? 0);
  return { inv, entry, codes, tax };
}

export const supplierInvoiceDef: RecordDef = {
  async load(ctx, id) {
    const { inv, tax } = await supplierInvoice(ctx, id);
    const suppliers = await prisma.supplier.findMany({ where: { companyId: ctx.companyId!, OR: [{ isActive: true }, { id: inv.supplierId }] }, orderBy: { name: "asc" } });
    return {
      title: `Facture fournisseur ${inv.reference}`,
      hint: "La dette et la comptabilité sont corrigées. Le stock se corrige sur la commande.",
      canEdit: true,
      canDelete: true,
      fields: [
        { name: "supplierId", label: "Fournisseur", type: "select", value: inv.supplierId, options: suppliers.map((s) => ({ value: s.id, label: s.name })) },
        { name: "date", label: "Date de la facture", type: "date", value: dayOf(inv.invoiceDate), required: true },
        { name: "dueDate", label: "Échéance", type: "date", value: inv.dueDate ? dayOf(inv.dueDate) : "" },
        { name: "ht", label: "Montant HT (FCFA)", type: "number", value: String(round(Number(inv.total) - tax)), required: true },
        { name: "tax", label: "TVA (FCFA)", type: "number", value: String(tax) },
      ],
    };
  },
  async save(ctx, id, v) {
    const { inv, entry, codes } = await supplierInvoice(ctx, id);
    const companyId = ctx.companyId!;
    const userId = userOf(ctx);
    if (!entry.last) throw new Error("Écriture de la facture introuvable.");
    const supplier = await prisma.supplier.findFirst({ where: { id: text(v, "supplierId"), companyId } });
    if (!supplier) throw new Error("Fournisseur introuvable.");
    const paid = Number(inv.paidAmount);
    if (supplier.id !== inv.supplierId && paid > 0) throw new Error("Facture déjà réglée : le fournisseur ne peut plus changer.");
    const ht = money(v, "ht", "Montant HT");
    const tax = money({ tax: text(v, "tax") || "0" }, "tax", "TVA", true);
    const total = round(ht + tax);
    if (total < paid - 0.005) throw new Error(`Le total est inférieur au montant déjà payé (${paid} FCFA) : corrigez d'abord le paiement.`);
    const date = chosenDate(text(v, "date"), inv.invoiceDate);
    const due = text(v, "dueDate") ? new Date(`${text(v, "dueDate")}T00:00:00.000Z`) : null;
    await prisma.$transaction(async (tx) => {
      const locked = await tx.supplierInvoice.updateMany({
        where: { id: inv.id, total: inv.total, paidAmount: inv.paidAmount },
        data: { supplierId: supplier.id, invoiceDate: date, dueDate: due, total, status: invoiceStatus(paid, total) },
      });
      if (!locked.count) throw new Error("Cette facture vient d'être modifiée : rouvrez-la.");
      await repost(tx, {
        companyId, agencyId: inv.agencyId, userId, sourceType: "supplier_invoice", sourceId: inv.id, journalCode: "AC",
        reference: inv.reference, label: `Facture fournisseur ${inv.reference} — ${supplier.name}`,
        net: entry.net, oldDate: entry.last!.entryDate, date,
        lines: [
          { accountCode: codes.expenseCode, debit: ht },
          ...(tax > 0 ? [{ accountCode: codes.vatCode, debit: tax }] : []),
          { accountCode: await auxAccountCode(tx, companyId, "supplier", supplier.id, codes.supplierCode), credit: total },
        ],
      });
      await logAudit({
        companyId, userId, agencyId: inv.agencyId, action: "update", entity: "supplier_invoice", entityId: inv.id,
        detail: `Facture ${inv.reference} corrigée : ${dayOf(inv.invoiceDate)} / ${Number(inv.total)} FCFA → ${dayOf(date)} / ${total} FCFA`,
      }, tx);
    }, { timeout: 30_000 });
    return `Facture ${inv.reference} modifiée.`;
  },
  remove: async (ctx, id) => (await import("@/lib/god-cancel")).removeSupplierInvoice(ctx, id),
};

// ─── Commande fournisseur déjà envoyée ───────────────────────────────────────

export async function correctPurchaseOrder(
  ctx: SessionContext,
  orderId: string,
  input: { supplierId: string; date: Date; expectedAt: Date | null; lines: { itemId: string; quantity: number; unitPrice: number }[] },
): Promise<string> {
  adminOnly(ctx);
  const companyId = ctx.companyId!;
  const userId = userOf(ctx);
  if (dayOf(input.date) > dayOf(new Date())) throw new Error("La date ne peut pas être dans le futur.");

  const status = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM purchase_orders WHERE id = ${orderId} FOR UPDATE`;
    const o = await tx.purchaseOrder.findFirst({ where: { id: orderId, companyId }, include: { lines: true } });
    if (!o || o.status === PurchaseStatus.DRAFT || o.status === PurchaseStatus.CANCELLED) throw new Error("Commande non modifiable.");

    const sum = <T,>(list: T[], key: (x: T) => string, value: (x: T) => number) => {
      const map = new Map<string, number>();
      for (const x of list) map.set(key(x), (map.get(key(x)) ?? 0) + value(x));
      return map;
    };
    // Les lignes déjà présentes restent modifiables, même si l'article est devenu une prestation.
    await assertPurchaseLines(tx, companyId, input.lines.filter((l) => !o.lines.some((x) => x.itemId === l.itemId)));

    const received = sum(o.lines, (l) => l.itemId, (l) => Number(l.received));
    const oldPrice = sum(o.lines, (l) => l.itemId, (l) => Number(l.received) * Number(l.unitPrice));
    const ordered = sum(input.lines, (l) => l.itemId, (l) => l.quantity);

    const moves = await tx.stockMovement.findMany({
      where: { companyId, agencyId: o.agencyId, reason: "purchase", reference: o.reference },
      orderBy: { createdAt: "asc" },
      select: { itemId: true, direction: true, quantity: true, unitCost: true, createdAt: true },
    });
    const stocked = sum(moves, (m) => m.itemId, (m) => (m.direction === "IN" ? 1 : -1) * Number(m.quantity));
    for (const [itemId, qty] of stocked) {
      if (qty - (received.get(itemId) ?? 0) > 0.0005) throw new Error("Des articles de cette commande ont été retournés : elle ne se modifie plus.");
    }

    // Quantités reçues après correction.
    const complete = o.lines.every((l) => Number(l.received) >= Number(l.quantity) - 0.0005);
    const nextReceived = new Map<string, number>();
    for (const itemId of new Set([...received.keys(), ...ordered.keys()])) {
      const got = received.get(itemId) ?? 0;
      const qty = ordered.get(itemId) ?? 0;
      if (!complete && qty < got - 0.0005) throw new Error("Une quantité est inférieure à ce qui a déjà été reçu.");
      nextReceived.set(itemId, complete ? qty : got);
    }

    const lastAt = moves.at(-1)?.createdAt;
    const moved = dayOf(input.date) !== dayOf(o.orderDate);
    const at = moved || !lastAt ? (dayOf(input.date) === dayOf(new Date()) ? new Date() : new Date(`${dayOf(input.date)}T12:00:00.000Z`)) : lastAt;
    const move = async (itemId: string, qty: number, unitCost: number, when: Date) => {
      if (Math.abs(qty) < 0.0005) return;
      const where = { agencyId_itemId: { agencyId: o.agencyId, itemId } };
      const level = await tx.stockLevel.findUnique({ where });
      if (Number(level?.quantity ?? 0) + qty < -0.0005) {
        const item = await tx.item.findUnique({ where: { id: itemId } });
        throw new Error(`Stock insuffisant pour réduire ${item?.name ?? "un article"} : une partie est déjà sortie.`);
      }
      await tx.stockLevel.upsert({ where, create: { agencyId: o.agencyId, itemId, quantity: qty }, update: { quantity: { increment: qty } } });
      await tx.stockMovement.create({
        data: { companyId, agencyId: o.agencyId, itemId, direction: qty > 0 ? "IN" : "OUT", quantity: Math.abs(qty), unitCost, reason: "purchase", reference: o.reference, createdById: userId, createdAt: when },
      });
    };

    for (const [itemId, qty] of nextReceived) {
      const got = received.get(itemId) ?? 0;
      const lines = input.lines.filter((l) => l.itemId === itemId);
      const unit = lines.length
        ? lines.reduce((s, l) => s + l.quantity * l.unitPrice, 0) / lines.reduce((s, l) => s + l.quantity, 0)
        : got > 0 ? (oldPrice.get(itemId) ?? 0) / got : 0;
      const before = got > 0 ? (oldPrice.get(itemId) ?? 0) / got : unit;
      if (qty === got && Math.abs(unit - before) < 0.005 && !moved) continue;

      // L'entrée d'origine est annulée à sa date, la nouvelle passée à la date corrigée.
      const original = moves.filter((m) => m.itemId === itemId).at(-1)?.createdAt ?? at;
      await move(itemId, qty - got, round(unit), qty > got ? at : original);
      const kept = Math.min(qty, got);
      // L'entrée avant la sortie : un article déjà vendu ne bloque pas une correction de prix.
      await move(itemId, kept, round(unit), at);
      await move(itemId, -kept, round(before), original);

      // Coût moyen pondéré : on remplace la valeur de l'ancienne entrée par la nouvelle.
      const item = await tx.item.findUniqueOrThrow({ where: { id: itemId } });
      const stock = Number((await tx.stockLevel.aggregate({ where: { itemId, agency: { companyId } }, _sum: { quantity: true } }))._sum.quantity ?? 0);
      const value = (stock - qty + got) * Number(item.purchasePrice) + qty * unit - got * before;
      if (stock > 0.0005 && value >= 0) await tx.item.update({ where: { id: itemId }, data: { purchasePrice: round(value / stock) } });
    }

    const left = new Map(nextReceived);
    const rows = input.lines.map((l, n) => {
      const available = left.get(l.itemId) ?? 0;
      const last = !input.lines.slice(n + 1).some((x) => x.itemId === l.itemId);
      const take = last ? available : Math.min(l.quantity, available);
      left.set(l.itemId, available - take);
      return { orderId: o.id, itemId: l.itemId, quantity: l.quantity, unitPrice: l.unitPrice, received: take };
    });
    await tx.purchaseOrderLine.deleteMany({ where: { orderId: o.id } });
    await tx.purchaseOrderLine.createMany({ data: rows });

    const billed = o.status === PurchaseStatus.INVOICED || o.status === PurchaseStatus.PAID;
    const all = rows.every((r) => r.received >= r.quantity - 0.0005);
    const some = rows.some((r) => r.received > 0.0005);
    const nextStatus = billed ? o.status : all ? PurchaseStatus.RECEIVED : some ? PurchaseStatus.PARTIALLY_RECEIVED : PurchaseStatus.ORDERED;
    const total = round(input.lines.reduce((s, l) => s + l.quantity * l.unitPrice, 0));
    await tx.purchaseOrder.update({ where: { id: o.id }, data: { supplierId: input.supplierId, orderDate: input.date, expectedAt: input.expectedAt, total, status: nextStatus } });
    await logAudit({
      companyId, userId, agencyId: o.agencyId, action: "update", entity: "purchase_order", entityId: o.id,
      detail: `Commande ${o.reference} corrigée : ${dayOf(o.orderDate)} / ${Number(o.total)} FCFA HT → ${dayOf(input.date)} / ${total} FCFA HT`,
    }, tx);
    return { billed, reference: o.reference };
  }, { timeout: 30_000 });

  return `Commande ${status.reference} modifiée.${status.billed ? " Corrigez aussi la facture fournisseur correspondante." : ""}`;
}
