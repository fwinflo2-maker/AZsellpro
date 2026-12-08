import { loadAccounts, requireBank } from "../data";
import { BankOpWindow } from "../bank-op-window";

export const instant = false;

export default async function VirementBanquePage() {
  const ctx = await requireBank();
  return <BankOpWindow mode="transfer" accounts={await loadAccounts(ctx)} canCreate={ctx.can("bank", "create")} />;
}
