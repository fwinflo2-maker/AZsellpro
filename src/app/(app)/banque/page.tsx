import { redirect } from "next/navigation";
import { connection } from "next/server";
import { getSessionContext } from "@/lib/session";
import { listBankOverview } from "@/lib/bank";
import { prisma } from "@/lib/prisma";
import { BanqueClient } from "./banque-client";

export const instant = false;

export default async function BanquePage() {
  await connection();
  const ctx = await getSessionContext();
  if (!ctx) redirect("/connexion");
  if (!ctx.can("bank", "view")) redirect("/espace");

  const companyId = ctx.companyId!;
  const accounts = await listBankOverview({ companyId, agencyIds: ctx.agencyIds, userId: ctx.dbUser?.id ?? null });

  const agencies = ctx.agencyIds.length
    ? await prisma.agency.findMany({ where: { id: { in: ctx.agencyIds }, isActive: true }, select: { id: true, code: true, name: true }, orderBy: { code: "asc" } })
    : [];

  return (
    <BanqueClient
      accounts={accounts.map((a) => ({
        id: a.id, name: a.name, bankName: a.bankName, accountNumber: a.accountNumber,
        agencyLabel: a.agencyLabel, balance: a.balance, statementBalance: a.statementBalance,
        statementDate: a.statementDate ? a.statementDate.toISOString() : null,
        gap: a.gap, unreconciledCount: a.unreconciledCount,
        transactions: a.transactions.map((t) => ({ ...t, date: t.date.toISOString() })),
      }))}
      agencies={agencies.map((a) => ({ id: a.id, label: `${a.code} — ${a.name}` }))}
      canCreate={ctx.can("bank", "create")}
      canEdit={ctx.can("bank", "edit")}
    />
  );
}
