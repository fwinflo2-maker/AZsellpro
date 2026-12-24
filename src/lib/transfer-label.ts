// Libellé de la destination d'un transfert de fonds (utilisable côté client).
import type { CashTransfer } from "@/lib/cash-transfers";

export function transferDestination(t: CashTransfer): string {
  if (t.destination === "bank") return `Banque ${t.bankName ?? ""}`.trim();
  if (t.destination === "head_office") return "Caisse coffre";
  const agency = `Agence ${t.targetAgencyName ?? ""}`.trim();
  return t.targetRegisterName ? `${t.targetRegisterName} — ${agency}` : agency;
}
