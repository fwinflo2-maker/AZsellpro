import { redirect } from "next/navigation";
import { connection } from "next/server";
import { DocStatus, DocType, SessionStatus } from "@prisma/client";
import { getSessionContext, scopeAgencyIds } from "@/lib/session";
import { listBankOverview } from "@/lib/bank";
import { prisma } from "@/lib/prisma";
import { CaissesBanqueClient } from "./caisses-banque-client";

export const instant = false;

const DAY_MS = 24 * 60 * 60 * 1000;

export default async function CaissesBanquePage() {
  await connection();
  const ctx = await getSessionContext();
  if (!ctx) redirect("/connexion");
  if (!ctx.can("cash", "view") && !ctx.can("bank", "view")) redirect("/espace");

  const companyId = ctx.companyId!;
  const agencyIds = scopeAgencyIds(ctx);
  const agencyId = ctx.agency?.id ?? agencyIds[0] ?? null;

  const [accounts, agencies, openSessions, customerInvoices, supplierInvoices] = await Promise.all([
    listBankOverview({ companyId, agencyIds, userId: ctx.dbUser?.id ?? null }),
    agencyIds.length
      ? prisma.agency.findMany({ where: { id: { in: agencyIds }, isActive: true }, select: { id: true, code: true, name: true }, orderBy: { code: "asc" } })
      : Promise.resolve([]),
    prisma.cashSession.findMany({
      where: { status: SessionStatus.OPEN, register: { agencyId: { in: agencyIds } } },
      include: { register: true, movements: { orderBy: { createdAt: "asc" } } },
    }),
    prisma.salesDocument.findMany({
      where: {
        companyId,
        agencyId: { in: agencyIds },
        type: DocType.INVOICE,
        status: { in: [DocStatus.VALIDATED, DocStatus.PARTIALLY_PAID] },
        dueDate: { not: null },
      },
      include: { customer: { select: { name: true, code: true } }, agency: { select: { code: true } } },
      orderBy: { dueDate: "asc" },
      take: 200,
    }),
    prisma.supplierInvoice.findMany({
      where: {
        companyId,
        agencyId: { in: agencyIds },
        status: { not: "PAID" },
        dueDate: { not: null },
      },
      include: { supplier: { select: { name: true, code: true } } },
      orderBy: { dueDate: "asc" },
      take: 200,
    }),
  ]);

  // Session de caisse : celle de l'agence courante (sinon première ouverte du périmètre).
  const session =
    openSessions.find((s) => s.register.agencyId === agencyId) ?? openSessions[0] ?? null;
  const cashier = session
    ? await prisma.user.findUnique({ where: { id: session.openedById }, select: { name: true } })
    : null;

  // Solde théorique par agence (sessions ouvertes) pour la carte trésorerie.
  const cashByAgency: Record<string, number> = {};
  for (const s of openSessions) {
    const ins = s.movements.filter((m) => m.direction === "IN").reduce((a, m) => a + Number(m.amount), 0);
    const outs = s.movements.filter((m) => m.direction === "OUT").reduce((a, m) => a + Number(m.amount), 0);
    cashByAgency[s.register.agencyId] =
      (cashByAgency[s.register.agencyId] ?? 0) + Number(s.openingAmount) + ins - outs;
  }
  const bankByAgency: Record<string, number> = {};
  let bankCentral = 0;
  for (const a of accounts) {
    if (a.agencyId) bankByAgency[a.agencyId] = (bankByAgency[a.agencyId] ?? 0) + a.balance;
    else bankCentral += a.balance;
  }

  const treasury = agencies.map((a) => ({
    id: a.id,
    code: a.code,
    name: a.name,
    cash: cashByAgency[a.id] ?? 0,
    bank: bankByAgency[a.id] ?? 0,
    total: (cashByAgency[a.id] ?? 0) + (bankByAgency[a.id] ?? 0),
  }));
  if (bankCentral !== 0 || Object.keys(bankByAgency).length !== agencies.length) {
    treasury.push({
      id: "__central__",
      code: "SIÈGE",
      name: "Comptes centraux",
      cash: 0,
      bank: bankCentral,
      total: bankCentral,
    });
  }

  // Échéances : 7 prochains jours glissants.
  // eslint-disable-next-line react-hooks/purity -- page serveur dynamique (connection() + instant=false)
  const horizon = Date.now() + 7 * DAY_MS;
  const echeances = [
    ...customerInvoices
      .filter((d) => d.dueDate && d.dueDate.getTime() <= horizon)
      .map((d) => ({
        id: d.id,
        date: d.dueDate!.toISOString().slice(0, 10),
        kind: "in" as const,
        kindLabel: "Encaissement",
        party: `${d.customer.code} — ${d.customer.name}`,
        reference: d.reference,
        agencyCode: d.agency.code,
        amount: Number(d.total) - Number(d.paidAmount),
      })),
    ...supplierInvoices
      .filter((d) => d.dueDate && d.dueDate.getTime() <= horizon)
      .map((d) => ({
        id: d.id,
        date: d.dueDate!.toISOString().slice(0, 10),
        kind: "out" as const,
        kindLabel: "Paiement",
        party: `${d.supplier.code} — ${d.supplier.name}`,
        reference: d.reference,
        agencyCode: agencies.find((a) => a.id === d.agencyId)?.code ?? "—",
        amount: Number(d.total) - Number(d.paidAmount),
      })),
  ]
    .filter((e) => e.amount > 0.005)
    .sort((a, b) => a.date.localeCompare(b.date));

  const sessionData = session
    ? {
        id: session.id,
        registerLabel: `${session.register.code} — ${session.register.name}`,
        agencyCode: session.register.agencyId
          ? (agencies.find((a) => a.id === session.register.agencyId)?.code ?? "")
          : "",
        openedAt: session.openedAt.toISOString(),
        cashier: cashier?.name ?? "—",
        openingAmount: Number(session.openingAmount),
        movements: session.movements.map((m) => ({
          id: m.id,
          direction: m.direction,
          amount: Number(m.amount),
          reason: m.reason,
          reference: m.reference,
          date: m.createdAt.toISOString(),
        })),
      }
    : null;

  return (
    <CaissesBanqueClient
      session={sessionData}
      accounts={accounts.map((a) => ({
        id: a.id,
        name: a.name,
        bankName: a.bankName,
        accountNumber: a.accountNumber,
        agencyLabel: a.agencyLabel,
        balance: a.balance,
        statementBalance: a.statementBalance,
        statementDate: a.statementDate ? a.statementDate.toISOString() : null,
        gap: a.gap,
        transactions: a.transactions.map((t) => ({ ...t, date: t.date.toISOString() })),
      }))}
      treasury={treasury}
      echeances={echeances}
      canCloseCash={ctx.can("cash", "close")}
      canBankEdit={ctx.can("bank", "edit")}
    />
  );
}
