import { redirect } from "next/navigation";
import { loadDocs, requireSales } from "./data";
import { DocumentsWindow } from "./documents-window";
import { PendingInvoices } from "@/components/pending-invoices";
import { readWip } from "@/lib/invoice-wip";
import { isCashier } from "@/lib/classic-home";
import { canEditValidated } from "@/lib/admin-invoice-edit";

export const instant = false;

export default async function VentesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const tab = typeof sp.tab === "string" ? sp.tab : "ALL";
  if (tab === "CREDIT_NOTE") redirect("/ventes/avoirs");
  const ctx = await requireSales();
  const wip = ctx.dbUser && ctx.can("sales", "create") ? await readWip(ctx.companyId!, ctx.dbUser.id) : null;
  return (
    <DocumentsWindow
      pending={wip && <PendingInvoices userId={ctx.dbUser!.id} server={wip} />}
      key={tab}
      docs={isCashier(ctx) ? (await loadDocs(ctx)).filter((d) => d.type === "QUOTE" || d.type === "INVOICE" || d.type === "CREDIT_NOTE") : await loadDocs(ctx)}
      initialTab={tab}
      canCreate={ctx.can("sales", "create")}
      canValidate={ctx.can("sales", "validate")}
      isAdmin={canEditValidated(ctx)}
      cashier={isCashier(ctx)}
    />
  );
}
