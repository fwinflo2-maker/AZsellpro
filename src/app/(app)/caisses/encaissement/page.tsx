import { loadCash, requireCash } from "../data";
import { CashMoveWindow } from "../cash-move-window";

export const instant = false;

export default async function EncaissementEspecesPage() {
  const ctx = await requireCash();
  const { sessions } = await loadCash(ctx);
  return <CashMoveWindow direction="IN" openSessions={sessions.filter((s) => s.status === "OPEN")} canCreate={ctx.can("cash", "create")} />;
}
