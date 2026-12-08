import { redirect } from "next/navigation";
import { connection } from "next/server";
import { getSessionContext } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { SaisieWindow } from "./saisie-window";

export const instant = false;

export default async function SaisiePage() {
  await connection();
  const ctx = await getSessionContext();
  if (!ctx) redirect("/connexion");
  if (!ctx.can("accounting", "view")) redirect("/espace");
  const companyId = ctx.companyId!;
  const [journals, accounts, customers, suppliers, recent, year] = await Promise.all([
    prisma.journal.findMany({ where: { companyId, isActive: true }, select: { code: true, label: true }, orderBy: { code: "asc" } }),
    prisma.account.findMany({ where: { companyId, isActive: true }, select: { code: true, label: true }, orderBy: { code: "asc" } }),
    prisma.customer.findMany({ where: { companyId, isActive: true }, select: { id: true, code: true, name: true }, orderBy: { name: "asc" } }),
    prisma.supplier.findMany({ where: { companyId, isActive: true }, select: { id: true, code: true, name: true }, orderBy: { name: "asc" } }),
    prisma.journalEntry.findMany({
      where: { companyId, sourceType: "manual" },
      orderBy: { createdAt: "desc" }, take: 15,
      select: { id: true, entryDate: true, reference: true, label: true, journal: { select: { code: true } }, lines: { select: { debit: true } } },
    }),
    prisma.fiscalYear.findFirst({ where: { companyId, status: "OPEN" }, orderBy: { startDate: "desc" }, select: { label: true, startDate: true, endDate: true } }),
  ]);
  return (
    <SaisieWindow
      canCreate={ctx.can("accounting", "create")}
      journals={journals}
      accounts={accounts.filter((a) => a.code.length >= 3)}
      customers={customers}
      suppliers={suppliers}
      fiscalYear={year ? { label: year.label, start: year.startDate.toISOString().slice(0, 10), end: year.endDate.toISOString().slice(0, 10) } : null}
      recent={recent.map((e) => ({
        id: e.id, date: e.entryDate.toISOString().slice(0, 10), reference: e.reference, label: e.label, journal: e.journal.code,
        total: e.lines.reduce((s, l) => s + Number(l.debit), 0),
      }))}
    />
  );
}
