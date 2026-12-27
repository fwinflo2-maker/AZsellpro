import { loadCash, requireCash } from "../data";
import { CashMoveWindow } from "../cash-move-window";
import { listPendingRefunds, settleWaitingCounterReturns } from "@/lib/counter-refunds";
import { listBankTransfers } from "@/lib/bank-transfers";
import { prisma } from "@/lib/prisma";
import { listCashTransfers, listDestinationBanks, listDestinationRegisters, listOriginRegisters, transferEntries } from "@/lib/cash-transfers";
import { canSeePieces } from "@/lib/accounting-piece";
import { scopeAgencyIds } from "@/lib/session";
import { VersementPanel } from "../versement/versement-panel";
import { canVerifyTransfers } from "../versement/rights";
import { counterpartChoices } from "@/lib/cash-accounts";
import { canEditValidated } from "@/lib/admin-invoice-edit";
import { picksOwnRegister } from "@/lib/principal-admin";

export const instant = false;

export default async function DecaissementEspecesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const versement = (await searchParams).type === "versement";
  const ctx = await requireCash();
  const agencyIds = scopeAgencyIds(ctx);
  await settleWaitingCounterReturns({ companyId: ctx.companyId!, agencyIds, userId: ctx.dbUser?.id });
  const [{ sessions, registers: cashRegisters }, refunds, transfers, accounts, registers, banks, origins] = await Promise.all([
    loadCash(ctx),
    listPendingRefunds(ctx.companyId!, agencyIds),
    listCashTransfers(ctx.companyId!, agencyIds),
    counterpartChoices(ctx.companyId!, "OUT"),
    listDestinationRegisters(ctx.companyId!),
    listDestinationBanks(ctx.companyId!),
    listOriginRegisters(ctx.companyId!, ctx.agencyIds),
  ]);
  const entries = await transferEntries(ctx.companyId!, transfers.slice(0, 100).map((t) => t.id));
  const [bankTransfers, bankAccounts] = await Promise.all([
    listBankTransfers(ctx.companyId!, agencyIds),
    // La banque comme origine : réservé à qui peut passer une opération bancaire.
    ctx.can("bank", "create")
      ? prisma.bankAccount.findMany({
          where: { companyId: ctx.companyId!, isActive: true, OR: [{ agencyId: null }, { agencyId: { in: agencyIds } }] },
          select: { id: true, name: true, bankName: true, balance: true },
          orderBy: { name: "asc" },
        })
      : [],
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
      closedRegisters={cashRegisters.filter((r) => !openSessions.some((s) => s.registerId === r.id))}
      canCreate={canCreate}
      mustChoose={picksOwnRegister(ctx)}
      showTransfer={versement}
      pendingTransfers={transfers.filter((t) => t.status === "pending").length}
      transfer={<VersementPanel origins={origins} agencyId={ctx.agency?.id ?? ""} openSessions={openSessions} registers={registers} banks={banks} bankOrigins={bankAccounts.map((b) => ({ id: b.id, name: b.name, bankName: b.bankName, balance: Number(b.balance) }))} bankTransfers={bankTransfers.slice(0, 100)} entries={entries} canSeePieces={canSeePieces(ctx)} transfers={transfers.slice(0, 100)} canCreate={canCreate} canVerify={canVerifyTransfers(ctx)} myAgencyIds={agencyIds} />}
    />
  );
}
