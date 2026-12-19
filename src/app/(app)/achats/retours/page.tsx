import { loadOrders, requirePurchases } from "../data";
import { isReturnable } from "../types";
import { RetoursAchatsWindow } from "./retours-window";
import { PurchaseReturnHistory } from "@/components/purchase-return-history";

export const instant = false;

export default async function RetoursAchatsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const ctx = await requirePurchases();
  const orders = (await loadOrders(ctx)).filter(isReturnable);
  const id = typeof sp.commande === "string" ? sp.commande : null;
  return (
    <RetoursAchatsWindow
      key={id ?? "none"}
      orders={orders}
      initialId={id}
      history={<PurchaseReturnHistory ctx={ctx} />}
      canReturn={ctx.can("purchases", "edit") || ctx.can("purchases", "validate")}
    />
  );
}
