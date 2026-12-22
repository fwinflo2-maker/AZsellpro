import { isCashier } from "@/lib/classic-home";
import { loadDocs, requireSales } from "../data";
import { isCreditable } from "../types";
import { AvoirsWindow } from "./avoirs-window";

export const instant = false;

export default async function AvoirsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const ctx = await requireSales();
  const docs = await loadDocs(ctx);
  const id = typeof sp.facture === "string" ? sp.facture : null;
  return (
    <AvoirsWindow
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
