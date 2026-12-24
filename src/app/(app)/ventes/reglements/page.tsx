import { loadDocs, requireSales } from "../data";
import { listDestinationBanks } from "@/lib/cash-transfers";
import { isPayable } from "../types";
import { ReglementClientWindow } from "./reglements-window";
import { PaymentHistory } from "@/components/payment-history";
import { canEditValidated } from "@/lib/admin-invoice-edit";
import { isCashier } from "@/lib/classic-home";
import { ensureCounterCustomer } from "@/lib/sales";

export const instant = false;

export default async function ReglementsClientsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const ctx = await requireSales();
  const docs = await loadDocs(ctx);
  const counter = await ensureCounterCustomer(ctx.companyId!);
  const banks = await listDestinationBanks(ctx.companyId!);
  const id = typeof sp.facture === "string" ? sp.facture : null;
  return <ReglementClientWindow key={id ?? "none"} banks={banks} invoices={docs.filter(isPayable)} initialId={id} history={<PaymentHistory ctx={ctx} kind="customerPayment" editable={canEditValidated(ctx)} />} canPay={ctx.can("sales", "create")} direct={isCashier(ctx)} counterId={counter.id} today={new Date().toISOString().slice(0, 10)} canDate={canEditValidated(ctx)} />;
}
