// Capital social : montant déclaré sur la fiche de l'entreprise, et ce qui en a
// réellement été apporté en comptabilité (compte 101 : caisse, banque, apport en
// nature, solde d'ouverture d'un compte).

import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";

export const CAPITAL_ACCOUNT = "101";

export interface CapitalStatus { capital: number; paid: number; remaining: number }

export async function capitalStatus(companyId: string, db: Prisma.TransactionClient = prisma): Promise<CapitalStatus> {
  const [company, sum] = await Promise.all([
    db.company.findUnique({ where: { id: companyId }, select: { shareCapital: true } }),
    db.journalEntryLine.aggregate({ where: { entry: { companyId }, account: { code: CAPITAL_ACCOUNT } }, _sum: { debit: true, credit: true } }),
  ]);
  const capital = Number(company?.shareCapital ?? 0);
  const paid = Math.round((Number(sum._sum.credit ?? 0) - Number(sum._sum.debit ?? 0)) * 100) / 100;
  return { capital, paid, remaining: Math.max(0, Math.round((capital - paid) * 100) / 100) };
}

/** Un apport en espèces ou en banque ne dépasse pas le capital déclaré. */
export async function assertCapitalContribution(db: Prisma.TransactionClient, companyId: string, amount: number) {
  const { capital, remaining } = await capitalStatus(companyId, db);
  if (!(capital > 0)) throw new Error("Renseignez d'abord le capital social sur la fiche de l'entreprise.");
  if (amount > remaining + 0.005) throw new Error(`Montant supérieur au capital restant à apporter (${remaining.toLocaleString("fr-FR")} FCFA).`);
}
