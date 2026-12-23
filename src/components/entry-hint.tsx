// Rappel de l'écriture SYSCOHADA que l'opération va passer, avant validation.

/** Compte de trésorerie selon le mode de règlement. */
export function moneyAccountName(method: string, received: boolean): string {
  if (method === "cash") return "571 Caisse";
  if (method === "mobile_money") return "552 Monnaie électronique (521 à défaut)";
  if (method === "check" && received) return "513 Chèques à encaisser (511 à défaut)";
  return "521 Banque";
}

export function EntryHint({ debit, credit, note }: { debit: string; credit: string; note?: string }) {
  return (
    <p style={{ margin: 0, padding: "6px 16px 8px", fontSize: 12.5, color: "var(--muted)" }}>
      <b>Écriture SYSCOHADA</b> — débit {debit} · crédit {credit}{note ? `. ${note}` : ""}
    </p>
  );
}
