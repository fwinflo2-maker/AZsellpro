import { requireBank } from "../data";
import { scopeAgencyIds } from "@/lib/session";
import { listCheckDeposits, listPendingChecks } from "@/lib/check-deposits";
import { listDestinationBanks } from "@/lib/cash-transfers";
import { RemiseChequesWindow } from "./remise-window";

export const instant = false;

export default async function RemiseChequesPage() {
  const ctx = await requireBank();
  const agencyIds = scopeAgencyIds(ctx);
  const [checks, deposits, banks] = await Promise.all([
    listPendingChecks(ctx.companyId!, agencyIds),
    listCheckDeposits(ctx.companyId!, agencyIds),
    listDestinationBanks(ctx.companyId!),
  ]);
  return <RemiseChequesWindow checks={checks} deposits={deposits} banks={banks} canCreate={ctx.can("bank", "create")} canCancel={ctx.can("bank", "edit")} />;
}
