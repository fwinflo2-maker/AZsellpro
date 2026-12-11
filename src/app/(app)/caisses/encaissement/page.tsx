import { loadCash, requireCash } from "../data";
import { CashMoveWindow } from "../cash-move-window";
import { capitalStatus } from "@/lib/capital";

export const instant = false;

export default async function EncaissementEspecesPage() {
  const ctx = await requireCash();
  const { sessions } = await loadCash(ctx);
  const capital = await capitalStatus(ctx.companyId!);
  return <CashMoveWindow direction="IN" capital={capital} openSessions={sessions.filter((s) => s.status === "OPEN")} canCreate={ctx.can("cash", "create")} />;
}
