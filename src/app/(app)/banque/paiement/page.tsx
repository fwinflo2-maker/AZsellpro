import { listSessions } from "@/lib/cash";
import { scopeAgencyIds } from "@/lib/session";
import { loadAccounts, requireBank } from "../data";
import { BankOpWindow } from "../bank-op-window";
import { counterpartChoices } from "@/lib/cash-accounts";

export const instant = false;

export default async function PaiementBanquePage() {
  const ctx = await requireBank();
  const [accounts, sessions] = await Promise.all([loadAccounts(ctx), listSessions(scopeAgencyIds(ctx), 50)]);
  const cashSessions = sessions.filter((s) => s.status === "OPEN").map((s) => ({ id: s.id, label: `${s.register.name} — ${s.register.agency.name}` }));
  return <BankOpWindow mode="withdrawal" natures={await counterpartChoices(ctx.companyId!, "OUT")} accounts={accounts} cashSessions={cashSessions} canCreate={ctx.can("bank", "create")} />;
}
