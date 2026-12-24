// Transferts de fonds qui partent d'une banque : retrait vers une caisse et
// virement entre comptes. Lus dans les opérations bancaires, pour figurer au
// suivi et au relevé des transferts avec ceux des caisses.

import { BankTxType } from "@prisma/client";
import { prisma } from "@/lib/prisma";

export interface BankTransfer {
  id: string;
  reference: string;
  createdAt: string;
  from: string;
  to: string;
  amount: number;
  /** Comptes SYSCOHADA débité et crédité. */
  debit: string;
  credit: string;
}

export async function listBankTransfers(companyId: string, agencyIds: string[]): Promise<BankTransfer[]> {
  const rows = await prisma.bankTransaction.findMany({
    where: { account: { companyId }, type: { in: [BankTxType.TRANSFER_OUT, BankTxType.TRANSFER_IN, BankTxType.WITHDRAWAL] } },
    select: { id: true, type: true, amount: true, reference: true, transactionDate: true, account: { select: { name: true, agencyId: true } } },
    orderBy: { transactionDate: "desc" },
  });
  const references = [...new Set(rows.flatMap((r) => (r.type === BankTxType.WITHDRAWAL && r.reference ? [r.reference] : [])))];
  // Un retrait n'est un transfert que si les espèces sont entrées dans une caisse (sinon : charge payée).
  const received = references.length
    ? await prisma.cashMovement.findMany({
        where: { reference: { in: references }, direction: "IN", reason: { startsWith: "Retrait " }, session: { register: { agency: { companyId } } } },
        select: { reference: true, createdAt: true, session: { select: { register: { select: { name: true, agencyId: true } } } } },
      })
    : [];
  const cash = new Map(received.map((m) => [m.reference!, m]));
  const incoming = new Map(rows.flatMap((r) => (r.type === BankTxType.TRANSFER_IN && r.reference ? [[r.reference, r.account] as const] : [])));
  const mine = (agencyId: string | null) => !agencyId || agencyIds.includes(agencyId);

  return rows.flatMap((r): BankTransfer[] => {
    const reference = r.reference ?? "";
    const base = { id: r.id, reference, amount: Number(r.amount), from: `Banque ${r.account.name}` };
    if (r.type === BankTxType.TRANSFER_OUT) {
      const target = incoming.get(reference);
      if (!target || !(mine(r.account.agencyId) || mine(target.agencyId))) return [];
      return [{ ...base, createdAt: r.transactionDate.toISOString(), to: `Banque ${target.name}`, debit: "521", credit: "521" }];
    }
    const movement = r.type === BankTxType.WITHDRAWAL ? cash.get(reference) : undefined;
    if (!movement || !agencyIds.includes(movement.session.register.agencyId)) return [];
    return [{ ...base, createdAt: movement.createdAt.toISOString(), to: movement.session.register.name, debit: "571", credit: "521" }];
  }).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}
