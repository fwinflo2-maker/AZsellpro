import { loadInvoices, requirePurchases } from "../data";
import { ReglementFournisseurWindow } from "./reglements-window";
import { PaymentHistory } from "@/components/payment-history";
import { canEditValidated } from "@/lib/admin-invoice-edit";

export const instant = false;

export default async function ReglementsFournisseursPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const ctx = await requirePurchases();
  const invoices = await loadInvoices(ctx);
  const id = typeof sp.facture === "string" ? sp.facture : null;
  return (
    <ReglementFournisseurWindow
      key={id ?? "none"}
      invoices={invoices.filter((i) => i.status !== "PAID")}
      initialId={id}
      history={<PaymentHistory ctx={ctx} kind="supplierPayment" editable={canEditValidated(ctx)} />} canPay={ctx.can("cash", "create") || ctx.can("bank", "create")}
    />
  );
}
