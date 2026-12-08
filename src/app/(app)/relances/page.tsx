import { redirect } from "next/navigation";
import { connection } from "next/server";
import { getSessionContext } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { canSeeTiersBalance } from "@/lib/tiers-balance";
import { dunningText, listDunning } from "@/lib/dunning";
import { amount } from "@/lib/format";
import { RelancesWindow } from "./relances-window";

export const instant = false;

export default async function RelancesPage() {
  await connection();
  const ctx = await getSessionContext();
  if (!ctx) redirect("/connexion");
  if (!canSeeTiersBalance(ctx, "customer")) redirect("/espace");
  const [rows, company] = await Promise.all([
    listDunning(ctx),
    prisma.company.findUnique({ where: { id: ctx.companyId! }, select: { name: true } }),
  ]);
  const canRecord = ctx.can("sales", "edit") || ctx.can("sales", "create") || ctx.can("accounting", "edit") || ctx.can("tiers", "edit");
  return (
    <RelancesWindow
      canRecord={canRecord}
      rows={rows.map((r) => ({
        customerId: r.customerId, code: r.code, name: r.name, phone: r.phone, email: r.email,
        overdue: Math.round(r.overdue), notDue: Math.round(r.notDue), maxLate: r.maxLate, count: r.invoices.length,
        suggested: r.suggested, last: r.last, historyCount: r.history.length,
        texts: [1, 2, 3].map((lvl) => dunningText(lvl, { company: company?.name ?? "", customer: r.name, total: amount(Math.round(r.overdue)), count: r.invoices.length })),
      }))}
    />
  );
}
