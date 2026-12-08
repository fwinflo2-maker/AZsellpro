import { loadAccounts, requireBank } from "../data";
import { BankOpWindow } from "../bank-op-window";

export const instant = false;

export default async function AutreEntreeBanquePage() {
  const ctx = await requireBank();
  return <BankOpWindow mode="receipt" accounts={await loadAccounts(ctx)} canCreate={ctx.can("bank", "create")} />;
}
