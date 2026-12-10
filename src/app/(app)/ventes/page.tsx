import { redirect } from "next/navigation";
import { loadDocs, requireSales } from "./data";
import { DocumentsWindow } from "./documents-window";
import { canEditValidated } from "@/lib/admin-invoice-edit";

export const instant = false;

export default async function VentesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const tab = typeof sp.tab === "string" ? sp.tab : "ALL";
  if (tab === "CREDIT_NOTE") redirect("/ventes/avoirs");
  const ctx = await requireSales();
  return (
    <DocumentsWindow
      key={tab}
      docs={await loadDocs(ctx)}
      initialTab={tab}
      canCreate={ctx.can("sales", "create")}
      canValidate={ctx.can("sales", "validate")}
      isAdmin={canEditValidated(ctx)}
    />
  );
}
