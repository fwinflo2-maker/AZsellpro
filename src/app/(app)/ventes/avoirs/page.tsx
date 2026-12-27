import { isCashier } from "@/lib/classic-home";
import { loadDocs, requireSales } from "../data";
import { isCreditable } from "../types";
import { AvoirsWindow } from "./avoirs-window";
import { listPendingRefunds, settleWaitingCounterReturns } from "@/lib/counter-refunds";
import { COUNTER_CUSTOMER_CODE } from "@/lib/sales";
import { scopeAgencyIds } from "@/lib/session";
import { prisma } from "@/lib/prisma";

export const instant = false;

export default async function AvoirsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const ctx = await requireSales();
  const docs = await loadDocs(ctx);
  const id = typeof sp.facture === "string" ? sp.facture : null;
  await settleWaitingCounterReturns({ companyId: ctx.companyId!, agencyIds: scopeAgencyIds(ctx), userId: ctx.dbUser?.id });
  const [refunds, counter] = await Promise.all([
    listPendingRefunds(ctx.companyId!, scopeAgencyIds(ctx)),
    prisma.customer.findFirst({ where: { companyId: ctx.companyId!, code: COUNTER_CUSTOMER_CODE }, select: { id: true } }),
  ]);
  return (
    <AvoirsWindow
      refunds={refunds}
      counterId={counter?.id ?? null}
      canRefund={ctx.can("cash", "create")}
      key={id ?? "none"}
      invoices={docs.filter(isCreditable)}
      creditNotes={docs.filter((d) => d.type === "CREDIT_NOTE")}
      initialId={id}
      canCreate={ctx.can("sales", "create")}
      canValidate={ctx.can("sales", "validate") || isCashier(ctx)}
      direct={isCashier(ctx)}
    />
  );
}
