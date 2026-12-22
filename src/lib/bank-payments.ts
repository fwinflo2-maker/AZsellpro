// Le solde d'un compte bancaire suit la comptabilité : quand un règlement client
// ou fournisseur touche le 521, le compte est mouvementé d'autant. Le lien
// règlement → opération est gardé dans company_settings (`bank.payment.<id>`),
// ce qui permet de suivre les corrections et les suppressions.

import { BankTxType, type Prisma } from "@prisma/client";

type Tx = Prisma.TransactionClient;
type Source = "payment" | "supplier_payment";

const PREFIX = "bank.payment.";
const round = (n: number) => Math.round(n * 100) / 100;

/** Net débit − crédit passé au 521 pour ce règlement. */
async function bankNet(tx: Tx, companyId: string, sourceType: Source, sourceId: string) {
  const lines = await tx.journalEntryLine.findMany({
    where: { entry: { companyId, sourceType, sourceId }, account: { code: { startsWith: "521" } } },
    select: { debit: true, credit: true },
  });
  return round(lines.reduce((s, l) => s + Number(l.debit) - Number(l.credit), 0));
}

async function findLink(tx: Tx, companyId: string, sourceId: string) {
  const row = await tx.companySetting.findFirst({ where: { companyId, key: PREFIX + sourceId }, select: { id: true, value: true } });
  return row ? { id: row.id, ...(row.value as unknown as { accountId: string; txId: string }) } : null;
}

/** Compte bancaire qui porte déjà ce règlement. */
export async function paymentBankAccountId(tx: Tx, companyId: string, sourceId: string) {
  return (await findLink(tx, companyId, sourceId))?.accountId ?? null;
}

/**
 * Règlement antérieur à ce suivi : il est au 521 mais n'a jamais bougé le solde.
 * Une correction ne doit alors rien ajouter au compte.
 */
export async function untrackedBankPayment(tx: Tx, companyId: string, sourceType: Source, sourceId: string) {
  return !(await findLink(tx, companyId, sourceId)) && Math.abs(await bankNet(tx, companyId, sourceType, sourceId)) >= 0.005;
}

/** À appeler après toute écriture d'un règlement (création, correction, annulation). */
export async function syncPaymentBank(
  tx: Tx,
  p: {
    companyId: string; agencyId: string; sourceType: Source; sourceId: string;
    /** Compte choisi à l'écran ; à défaut celui déjà utilisé, sinon celui de l'agence. */
    bankAccountId?: string | null;
    label: string; reference?: string | null; date: Date;
  },
) {
  const net = await bankNet(tx, p.companyId, p.sourceType, p.sourceId);
  const link = await findLink(tx, p.companyId, p.sourceId);
  const previous = link ? await tx.bankTransaction.findUnique({ where: { id: link.txId } }) : null;

  let accountId: string | null = null;
  if (Math.abs(net) >= 0.005) {
    if (p.bankAccountId && p.bankAccountId !== link?.accountId) {
      const chosen = await tx.bankAccount.findFirst({ where: { id: p.bankAccountId, companyId: p.companyId, isActive: true }, select: { id: true } });
      if (!chosen) throw new Error("Compte bancaire introuvable.");
      accountId = chosen.id;
    } else if (link) {
      accountId = link.accountId;
    } else {
      const accounts = await tx.bankAccount.findMany({
        where: { companyId: p.companyId, isActive: true },
        select: { id: true, agencyId: true },
        orderBy: { name: "asc" },
      });
      accountId = (accounts.find((a) => a.agencyId === p.agencyId) ?? accounts.find((a) => !a.agencyId) ?? accounts[0])?.id ?? null;
    }
  }

  if (previous) {
    const signed = previous.type === BankTxType.DEPOSIT ? Number(previous.amount) : -Number(previous.amount);
    await tx.bankAccount.update({ where: { id: previous.accountId }, data: { balance: { decrement: signed } } });
  }

  // Aucun compte bancaire enregistré, ou règlement qui ne touche plus la banque.
  if (!accountId) {
    if (previous) await tx.bankTransaction.delete({ where: { id: previous.id } });
    if (link) await tx.companySetting.delete({ where: { id: link.id } });
    return;
  }

  const data = {
    accountId,
    type: net > 0 ? BankTxType.DEPOSIT : BankTxType.WITHDRAWAL,
    amount: Math.abs(net),
    label: p.label.slice(0, 190),
    reference: p.reference ?? null,
    transactionDate: p.date,
  };
  await tx.bankAccount.update({ where: { id: accountId }, data: { balance: { increment: net } } });
  const same = previous && previous.accountId === accountId && previous.type === data.type && Number(previous.amount) === data.amount;
  const row = previous
    ? await tx.bankTransaction.update({ where: { id: previous.id }, data: { ...data, reconciled: same ? previous.reconciled : false } })
    : await tx.bankTransaction.create({ data });
  const value = { accountId, txId: row.id };
  if (link) await tx.companySetting.update({ where: { id: link.id }, data: { value } });
  else await tx.companySetting.create({ data: { companyId: p.companyId, key: PREFIX + p.sourceId, value } });
}
