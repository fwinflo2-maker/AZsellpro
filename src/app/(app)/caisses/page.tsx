import { redirect } from "next/navigation";
import { loadCash, requireCash } from "./data";
import { SessionsWindow } from "./sessions-window";
import { canEditValidated } from "@/lib/admin-invoice-edit";
import { listDestinationAgencies, listDestinationBanks } from "@/lib/cash-transfers";

export const instant = false;

export default async function CaissesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  // Anciens liens ?sens=in / ?sens=out → fenêtres dédiées.
  const sens = (await searchParams).sens;
  if (sens === "in") redirect("/caisses/encaissement");
  if (sens === "out") redirect("/caisses/decaissement");
  const ctx = await requireCash();
  const [{ sessions, registers }, banks, agencies] = await Promise.all([loadCash(ctx), listDestinationBanks(ctx.companyId!), listDestinationAgencies(ctx.companyId!)]);
  return <SessionsWindow sessions={sessions} registers={registers} banks={banks.map((b) => ({ id: b.id, name: b.name }))} agencies={agencies} canCreate={ctx.can("cash", "create")} canClose={ctx.can("cash", "close")} isAdmin={canEditValidated(ctx)} />;
}
