import { loadDocs, requireSales } from "../data";
import { isPayable } from "../types";
import { ReglementClientWindow } from "./reglements-window";
import { PaymentHistory } from "@/components/payment-history";
import { canEditValidated } from "@/lib/admin-invoice-edit";

export const instant = false;

export default async function ReglementsClientsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const ctx = await requireSales();
  const docs = await loadDocs(ctx);
  const id = typeof sp.facture === "string" ? sp.facture : null;
  return <ReglementClientWindow key={id ?? "none"} invoices={docs.filter(isPayable)} initialId={id} history={<PaymentHistory ctx={ctx} kind="customerPayment" editable={canEditValidated(ctx)} />} canPay={ctx.can("sales", "create")} />;
}
