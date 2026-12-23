import { loadCash, requireCash } from "../data";
import { CashMoveWindow } from "../cash-move-window";
import { listPendingRefunds } from "@/lib/counter-refunds";
import { listCashTransfers, listDestinationAgencies, listDestinationBanks } from "@/lib/cash-transfers";
import { scopeAgencyIds } from "@/lib/session";
import { VersementPanel } from "../versement/versement-panel";
import { canVerifyTransfers } from "../versement/rights";
import { counterpartChoices } from "@/lib/cash-accounts";
import { canEditValidated } from "@/lib/admin-invoice-edit";

export const instant = false;

export default async function DecaissementEspecesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const versement = (await searchParams).type === "versement";
  const ctx = await requireCash();
  const agencyIds = scopeAgencyIds(ctx);
  const [{ sessions }, refunds, transfers, banks, agencies, accounts] = await Promise.all([
    loadCash(ctx),
    listPendingRefunds(ctx.companyId!, agencyIds),
    listCashTransfers(ctx.companyId!, agencyIds),
    listDestinationBanks(ctx.companyId!),
    listDestinationAgencies(ctx.companyId!),
    counterpartChoices(ctx.companyId!, "OUT"),
  ]);
  const openSessions = sessions.filter((s) => s.status === "OPEN");
  const canCreate = ctx.can("cash", "create");
  return (
    <CashMoveWindow
      direction="OUT"
      isAdmin={canEditValidated(ctx)}
      accounts={accounts}
      refunds={refunds}
      openSessions={openSessions}
      canCreate={canCreate}
      showTransfer={versement}
      pendingTransfers={transfers.filter((t) => t.status === "pending").length}
      transfer={<VersementPanel openSessions={openSessions} banks={banks} agencies={agencies} transfers={transfers.slice(0, 100)} canCreate={canCreate} canVerify={canVerifyTransfers(ctx)} myAgencyIds={agencyIds} />}
    />
  );
}
