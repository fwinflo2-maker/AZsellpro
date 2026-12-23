import { loadCash, requireCash } from "../data";
import { CashMoveWindow } from "../cash-move-window";
import { AdvanceWindow } from "../advance-window";
import { capitalStatus } from "@/lib/capital";
import { listAdvances } from "@/lib/advances";
import { listCounterBuyers } from "@/lib/counter-buyers";
import { COUNTER_CUSTOMER_CODE } from "@/lib/sales";
import { scopeAgencyIds } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { canEditValidated } from "@/lib/admin-invoice-edit";
import { counterpartChoices } from "@/lib/cash-accounts";

export const instant = false;

export default async function EncaissementEspecesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const ctx = await requireCash();
  const companyId = ctx.companyId!;

  if (sp.type === "avance") {
    const agencyIds = scopeAgencyIds(ctx);
    const [customers, buyers, agencies, advances] = await Promise.all([
      prisma.customer.findMany({ where: { companyId, isActive: true, code: { not: COUNTER_CUSTOMER_CODE } }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
      listCounterBuyers(companyId),
      prisma.agency.findMany({ where: { id: { in: agencyIds }, companyId, isActive: true }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
      listAdvances(companyId, { agencyIds }),
    ]);
    return (
      <AdvanceWindow
        customers={customers}
        buyers={buyers.map((b) => ({ id: b.id, name: b.name, phone: b.phone }))}
        agencies={agencies}
        advances={advances.reverse()}
        canCreate={ctx.can("sales", "create") || ctx.can("cash", "create")}
        isAdmin={canEditValidated(ctx)}
      />
    );
  }

  const { sessions } = await loadCash(ctx);
  const capital = await capitalStatus(companyId);
  return <CashMoveWindow direction="IN" isAdmin={canEditValidated(ctx)} accounts={await counterpartChoices(companyId, "IN")} capital={capital} openSessions={sessions.filter((s) => s.status === "OPEN")} canCreate={ctx.can("cash", "create")} />;
}
