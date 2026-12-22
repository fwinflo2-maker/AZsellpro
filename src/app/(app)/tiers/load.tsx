// Fenêtres Clients / Fournisseurs : chargement serveur commun.

import { redirect } from "next/navigation";
import { connection } from "next/server";
import { getSessionContext } from "@/lib/session";
import { listTiers } from "@/lib/tiers";
import { auxAccountMap } from "@/lib/tiers-accounts";
import { portalStatusMap } from "@/lib/customer-portal";
import { tiersLedger } from "@/lib/tiers-ledger";
import { customerFiscalMap } from "@/lib/sfec";
import { canUseReports } from "@/lib/report-params";
import { isCashier } from "@/lib/classic-home";
import { TiersWindow } from "./tiers-window";

export async function renderTiersWindow(kind: "customer" | "supplier", sp: Record<string, string | string[] | undefined>) {
  await connection();
  const ctx = await getSessionContext();
  if (!ctx) redirect("/connexion");
  const canView = ctx.can("tiers", "view") || ctx.can("sales", "view") || ctx.can("purchases", "view");
  if (!canView) redirect("/espace");

  const [{ customers, suppliers }, accounts, portal] = await Promise.all([
    listTiers(ctx.companyId!),
    auxAccountMap(ctx.companyId!, kind),
    kind === "customer" ? portalStatusMap(ctx.companyId!) : Promise.resolve(new Map<string, { email: string; enabled: boolean; lastLoginAt: string | null }>()),
  ]);
  // Débit / crédit / solde lus dans le grand livre (balance auxiliaire SYSCOHADA).
  const [{ byParty: ledger }, fiscal] = await Promise.all([
    tiersLedger(ctx.companyId!, kind),
    kind === "customer" ? customerFiscalMap(ctx.companyId!) : Promise.resolve(new Map()),
  ]);
  const canCreate = ctx.can("tiers", "create") || ctx.can("sales", "create") || ctx.can("purchases", "create");
  const canEdit = ctx.can("tiers", "edit") || ctx.can("sales", "edit") || ctx.can("purchases", "edit");
  const id = typeof sp.id === "string" ? sp.id : null;

  const rows = kind === "customer"
    ? customers.map((c) => ({
        id: c.id, code: c.code, name: c.name, type: c.type,
        phone: c.phone, email: c.email, address: c.address,
        creditLimit: Number(c.creditLimit), paymentTermsDays: c.paymentTermsDays, isActive: c.isActive,
        activity: `${c._count.documents} doc. · ${c._count.payments} règl.`,
        account: accounts.get(c.id) ?? null,
        portal: portal.get(c.id) ?? null,
        fiscal: fiscal.get(c.id) ?? null,
        debit: ledger.get(c.id)?.debit ?? 0,
        credit: ledger.get(c.id)?.credit ?? 0,
      }))
    : suppliers.map((s) => ({
        id: s.id, code: s.code, name: s.name, type: "SUPPLIER",
        phone: s.phone, email: s.email, address: s.address,
        creditLimit: 0, paymentTermsDays: s.paymentTermsDays, isActive: s.isActive,
        activity: `${s._count.purchaseOrders} cde · ${s._count.supplierInvoices} fact.`,
        account: accounts.get(s.id) ?? null,
        debit: ledger.get(s.id)?.debit ?? 0,
        credit: ledger.get(s.id)?.credit ?? 0,
      }));

  return <TiersWindow key={id ?? "new"} kind={kind} rows={rows} canCreate={canCreate} canEdit={canEdit} canList={canUseReports(ctx)} canImport={ctx.profile.scope !== "agency" && ctx.can("administration", "edit")} initialEditId={id} noOpening={isCashier(ctx)} />;
}
