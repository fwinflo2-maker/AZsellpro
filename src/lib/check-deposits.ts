// Remise de chèques en banque (SYSCOHADA : 521 / 513 « Chèques à encaisser »).
// Un règlement client par chèque reste au 513 (ou 511) tant qu'il n'est pas remis.
// La remise crédite ce compte, débite la banque et mouvemente le compte bancaire.
//
// Suivi dans company_settings, sans migration : une clé `bank.check_deposit.<id>`
// par bordereau et une clé `bank.check.<paiement>` par chèque remis (son unicité
// empêche de remettre deux fois le même chèque).

import { randomUUID } from "node:crypto";
import { BankTxType, type Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { nextReference } from "@/lib/refs";
import { postJournalEntry } from "@/lib/accounting";
import { logAudit } from "@/lib/audit";

const DEPOSIT = "bank.check_deposit.";
const CHECK = "bank.check.";
const round = (n: number) => Math.round(n * 100) / 100;

export interface PendingCheck {
  paymentId: string;
  date: string;
  customer: string;
  invoice: string | null;
  number: string | null;
  amount: number;
  agencyId: string;
  /** Compte d'attente débité à l'encaissement (513 ou 511). */
  account: string;
}

export interface CheckDeposit {
  id: string;
  reference: string;
  accountId: string;
  accountName: string;
  txId: string;
  date: string;
  total: number;
  createdByName: string;
  checks: PendingCheck[];
}

export interface DepositScope {
  companyId: string;
  agencyIds: string[];
  userId?: string | null;
  userName: string;
}

/** Chèques clients reçus et pas encore remis en banque. */
export async function listPendingChecks(companyId: string, agencyIds: string[], db: Prisma.TransactionClient | typeof prisma = prisma): Promise<PendingCheck[]> {
  const [payments, marked] = await Promise.all([
    db.customerPayment.findMany({
      where: { companyId, agencyId: { in: agencyIds }, method: "check", amount: { gt: 0 } },
      include: { customer: { select: { name: true } }, document: { select: { reference: true } } },
      orderBy: { paidAt: "asc" },
    }),
    db.companySetting.findMany({ where: { companyId, key: { startsWith: CHECK } }, select: { key: true } }),
  ]);
  const done = new Set(marked.map((m) => m.key.slice(CHECK.length)));
  const open = payments.filter((p) => !done.has(p.id));
  if (!open.length) return [];
  const lines = await db.journalEntryLine.findMany({
    where: {
      entry: { companyId, sourceType: "payment", sourceId: { in: open.map((p) => p.id) } },
      account: { OR: [{ code: { startsWith: "513" } }, { code: { startsWith: "511" } }] },
    },
    select: { debit: true, credit: true, entry: { select: { sourceId: true } }, account: { select: { code: true } } },
  });
  const held = new Map<string, Map<string, number>>();
  for (const l of lines) {
    const byCode = held.get(l.entry.sourceId!) ?? new Map<string, number>();
    byCode.set(l.account.code, round((byCode.get(l.account.code) ?? 0) + Number(l.debit) - Number(l.credit)));
    held.set(l.entry.sourceId!, byCode);
  }
  return open.flatMap((p) => {
    const account = [...(held.get(p.id) ?? [])].find(([, v]) => v > 0.005)?.[0];
    return account ? [{
      paymentId: p.id, date: p.paidAt.toISOString(), customer: p.customer.name, invoice: p.document?.reference ?? null,
      number: p.reference, amount: Number(p.amount), agencyId: p.agencyId, account,
    }] : [];
  });
}

export async function listCheckDeposits(companyId: string, agencyIds: string[]): Promise<CheckDeposit[]> {
  const rows = await prisma.companySetting.findMany({ where: { companyId, key: { startsWith: DEPOSIT } }, select: { value: true } });
  return rows
    .map((r) => r.value as unknown as CheckDeposit)
    .filter((d) => d.checks.every((c) => agencyIds.includes(c.agencyId)))
    .sort((a, b) => b.date.localeCompare(a.date));
}

/** Un chèque déjà remis ne se corrige ni ne se supprime sans annuler la remise. */
export async function assertCheckNotDeposited(db: Prisma.TransactionClient | typeof prisma, companyId: string, paymentId: string) {
  const row = await db.companySetting.findFirst({ where: { companyId, key: CHECK + paymentId }, select: { value: true } });
  if (!row) return;
  const { reference } = row.value as unknown as { reference: string };
  throw new Error(`Ce chèque a été remis en banque (${reference}) : annulez d'abord la remise (Trésorerie → Remise de chèques).`);
}

export async function depositChecks(scope: DepositScope, input: { accountId: string; paymentIds: string[]; date: string }) {
  const { companyId } = scope;
  const ids = [...new Set(input.paymentIds)];
  if (!ids.length) throw new Error("Cochez au moins un chèque.");
  const today = new Date().toISOString().slice(0, 10);
  const date = input.date === today || !input.date ? new Date() : new Date(`${input.date}T12:00:00.000Z`);
  if (Number.isNaN(date.getTime())) throw new Error("Date invalide.");
  if (input.date > today) throw new Error("La date ne peut pas être dans le futur.");

  return prisma.$transaction(async (tx) => {
    const bank = await tx.bankAccount.findFirst({ where: { id: input.accountId, companyId, isActive: true } });
    if (!bank) throw new Error("Choisissez le compte bancaire.");
    if (bank.agencyId && !scope.agencyIds.includes(bank.agencyId)) throw new Error("Compte hors de votre périmètre.");
    const checks = (await listPendingChecks(companyId, scope.agencyIds, tx)).filter((c) => ids.includes(c.paymentId));
    if (checks.length !== ids.length) throw new Error("Un des chèques a déjà été remis ou n'existe plus : actualisez la page.");

    const total = round(checks.reduce((s, c) => s + c.amount, 0));
    const id = randomUUID();
    const reference = await nextReference(tx, companyId, "BNK", bank.agencyId);
    const label = `Remise de ${checks.length} chèque(s) — ${bank.name}`.slice(0, 190);
    const bankAgency = bank.agencyId ?? checks[0].agencyId;

    // Crédit du compte d'attente, agence par agence.
    const credits = new Map<string, { accountCode: string; agencyId: string; credit: number }>();
    for (const c of checks) {
      const key = `${c.account}|${c.agencyId}`;
      const line = credits.get(key) ?? { accountCode: c.account, agencyId: c.agencyId, credit: 0 };
      line.credit = round(line.credit + c.amount);
      credits.set(key, line);
    }
    await postJournalEntry(tx, {
      companyId, journalCode: "BQ", entryDate: date, reference, label, sourceType: "check_deposit", sourceId: id,
      agencyId: bankAgency, createdById: scope.userId ?? null,
      lines: [{ accountCode: "521", debit: total, agencyId: bankAgency }, ...credits.values()],
    });

    await tx.bankAccount.update({ where: { id: bank.id }, data: { balance: { increment: total } } });
    const row = await tx.bankTransaction.create({
      data: { accountId: bank.id, type: BankTxType.DEPOSIT, amount: total, label, reference, transactionDate: date },
    });
    const deposit: CheckDeposit = {
      id, reference, accountId: bank.id, accountName: bank.name, txId: row.id, date: date.toISOString(),
      total, createdByName: scope.userName, checks,
    };
    await tx.companySetting.create({ data: { companyId, key: DEPOSIT + id, value: deposit as unknown as Prisma.InputJsonValue } });
    for (const c of checks) {
      await tx.companySetting.create({ data: { companyId, key: CHECK + c.paymentId, value: { depositId: id, reference } } });
    }
    await logAudit({
      companyId, userId: scope.userId ?? null, agencyId: bankAgency, action: "create", entity: "check_deposit", entityId: id,
      detail: `${reference} : ${checks.length} chèque(s), ${total} FCFA remis sur « ${bank.name} »`,
    }, tx);
    return reference;
  }, { timeout: 30_000 });
}

/** Saisie erronée ou chèque rejeté : écriture inverse, les chèques redeviennent à remettre. */
export async function cancelCheckDeposit(scope: DepositScope, id: string) {
  const { companyId } = scope;
  return prisma.$transaction(async (tx) => {
    const record = await tx.companySetting.findFirst({ where: { companyId, key: DEPOSIT + id } });
    const deposit = record?.value as unknown as CheckDeposit | undefined;
    if (!record || !deposit || !deposit.checks.every((c) => scope.agencyIds.includes(c.agencyId))) throw new Error("Remise introuvable.");

    const row = await tx.bankTransaction.findUnique({ where: { id: deposit.txId } });
    if (row?.reconciled) throw new Error("Cette remise est rapprochée : dépointez-la d'abord.");
    // La suppression du bordereau sert de verrou contre une double annulation.
    const gone = await tx.companySetting.deleteMany({ where: { id: record.id } });
    if (!gone.count) throw new Error("Cette remise vient d'être annulée.");

    const lines = await tx.journalEntryLine.findMany({
      where: { entry: { companyId, sourceType: "check_deposit", sourceId: id } },
      select: { debit: true, credit: true, agencyId: true, account: { select: { code: true } } },
    });
    await postJournalEntry(tx, {
      companyId, journalCode: "BQ", entryDate: new Date(deposit.date), reference: deposit.reference,
      label: `Annulation remise de chèques ${deposit.reference}`, sourceType: "check_deposit", sourceId: id,
      createdById: scope.userId ?? null,
      lines: lines.map((l) => ({ accountCode: l.account.code, debit: Number(l.credit), credit: Number(l.debit), agencyId: l.agencyId })),
    });
    if (row) {
      await tx.bankAccount.update({ where: { id: row.accountId }, data: { balance: { decrement: row.amount } } });
      await tx.bankTransaction.delete({ where: { id: row.id } });
    }
    await tx.companySetting.deleteMany({ where: { companyId, key: { in: deposit.checks.map((c) => CHECK + c.paymentId) } } });
    await logAudit({
      companyId, userId: scope.userId ?? null, action: "delete", entity: "check_deposit", entityId: id,
      detail: `Remise ${deposit.reference} annulée — ${deposit.total} FCFA`,
    }, tx);
    return deposit.reference;
  }, { timeout: 30_000 });
}
