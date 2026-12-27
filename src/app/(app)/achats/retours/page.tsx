import { loadOrders, requirePurchases } from "../data";
import { isReturnable } from "../types";
import { RetoursAchatsWindow } from "./retours-window";
import { PurchaseReturnHistory } from "@/components/purchase-return-history";
import { listSupplierRefunds, orderCashPaid, vatRateResolver } from "@/lib/purchases";
import { SupplierRefundPanel } from "@/components/supplier-refund-panel";
import { scopeAgencyIds } from "@/lib/session";
import { prisma } from "@/lib/prisma";

export const instant = false;

export default async function RetoursAchatsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const ctx = await requirePurchases();
  const orders = (await loadOrders(ctx)).filter(isReturnable);
  const id = typeof sp.commande === "string" ? sp.commande : null;
  // Ce qui peut être rendu en espèces : commandes facturées, à hauteur de ce qui a été payé.
  const rateOf = await vatRateResolver(prisma, ctx.companyId!);
  const invoiced = orders.filter((o) => o.status === "INVOICED");
  const [paid, lines] = await Promise.all([
    Promise.all(invoiced.map(async (o) => [o.id, (await orderCashPaid(prisma, ctx.companyId!, o.id, o.reference)).paid] as const)),
    prisma.purchaseOrderLine.findMany({ where: { id: { in: invoiced.flatMap((o) => o.lines.map((l) => l.id)) } }, select: { id: true, itemId: true } }),
  ]);
  return (
    <RetoursAchatsWindow
      paid={ctx.can("cash", "create") ? Object.fromEntries(paid) : {}}
      rates={Object.fromEntries(lines.map((l) => [l.id, rateOf(l.itemId)]))}
      key={id ?? "none"}
      orders={orders}
      initialId={id}
      history={<>
        <SupplierRefundPanel refunds={await listSupplierRefunds(ctx.companyId!, scopeAgencyIds(ctx))} canPay={ctx.can("cash", "create")} />
        <PurchaseReturnHistory ctx={ctx} />
      </>}
      canReturn={ctx.can("purchases", "edit") || ctx.can("purchases", "validate")}
    />
  );
}
