import { loadAccounts, requireBank } from "../data";
import { BankOpWindow } from "../bank-op-window";
import { counterpartChoices } from "@/lib/cash-accounts";

export const instant = false;

export default async function AutreEntreeBanquePage() {
  const ctx = await requireBank();
  return <BankOpWindow mode="receipt" natures={await counterpartChoices(ctx.companyId!, "IN")} accounts={await loadAccounts(ctx)} canCreate={ctx.can("bank", "create")} />;
}
