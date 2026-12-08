// Chargement serveur commun aux fenêtres Banque.

import { redirect } from "next/navigation";
import { connection } from "next/server";
import { getSessionContext, type SessionContext } from "@/lib/session";
import { listBankOverview } from "@/lib/bank";
import type { AccountRow } from "./types";

export async function requireBank(): Promise<SessionContext> {
  await connection();
  const ctx = await getSessionContext();
  if (!ctx) redirect("/connexion");
  if (!ctx.can("bank", "view")) redirect("/espace");
  return ctx;
}

export async function loadAccounts(ctx: SessionContext): Promise<AccountRow[]> {
  const accounts = await listBankOverview({ companyId: ctx.companyId!, agencyIds: ctx.agencyIds, userId: ctx.dbUser?.id ?? null });
  return accounts.map((a) => ({
    id: a.id, name: a.name, bankName: a.bankName, accountNumber: a.accountNumber,
    agencyLabel: a.agencyLabel, balance: a.balance, statementBalance: a.statementBalance,
    statementDate: a.statementDate ? a.statementDate.toISOString() : null,
    gap: a.gap, unreconciledCount: a.unreconciledCount,
    transactions: a.transactions.map((t) => ({ ...t, date: t.date.toISOString() })),
  }));
}
