// Types et libellés partagés par les fenêtres Banque.

export interface TxRow {
  id: string; type: string; amount: number; label: string | null; reference: string | null;
  date: string; reconciled: boolean;
}
export interface AccountRow {
  id: string; name: string; bankName: string | null; accountNumber: string | null;
  agencyLabel: string; balance: number; statementBalance: number; statementDate: string | null;
  gap: number; unreconciledCount: number; transactions: TxRow[];
}

export const TX_LABEL: Record<string, string> = {
  DEPOSIT: "Dépôt", WITHDRAWAL: "Retrait", TRANSFER_IN: "Virement entrant",
  TRANSFER_OUT: "Virement sortant", FEE: "Frais",
};
export const TX_SIGN: Record<string, number> = {
  DEPOSIT: 1, TRANSFER_IN: 1, WITHDRAWAL: -1, TRANSFER_OUT: -1, FEE: -1,
};
