import { loadAccounts, requireBank } from "./data";
import { ComptesWindow } from "./comptes-window";
import { TreasuryPanels } from "./treasury-panels";

export const instant = false;

export default async function BanquePage() {
  const ctx = await requireBank();
  return <ComptesWindow accounts={await loadAccounts(ctx)} canCreate={ctx.can("bank", "create")} canEdit={ctx.can("bank", "edit")} canDelete={ctx.can("bank", "delete")}><TreasuryPanels ctx={ctx} /></ComptesWindow>;
}
