// Présentation du brouillard de caisse (écran et PDF) : journées et centralisation.

export interface DayGroup<T> { day: string; rows: (T & { n: number; time: string })[]; in: number; out: number; balance: number }

const round = (v: number) => Math.round(v * 100) / 100;

/** Regroupe les lignes (déjà chronologiques, date « jj/mm/aaaa hh:mm ») par journée et les numérote. */
export function byDay<T extends { date: string; direction: "IN" | "OUT"; amount: number; balanceAfter: number }>(rows: T[], firstNumber = 1): DayGroup<T>[] {
  const days: DayGroup<T>[] = [];
  rows.forEach((row, index) => {
    const day = row.date.slice(0, 10);
    let group = days[days.length - 1];
    if (!group || group.day !== day) {
      group = { day, rows: [], in: 0, out: 0, balance: row.balanceAfter };
      days.push(group);
    }
    group.rows.push({ ...row, n: firstNumber + index, time: row.date.slice(-5) });
    if (row.direction === "IN") group.in = round(group.in + row.amount);
    else group.out = round(group.out + row.amount);
    group.balance = row.balanceAfter;
  });
  return days;
}

type Account = { id: string | null; code: string; label: string };

/**
 * Au brouillard, le 585 « Virements de fonds » (compte de passage) laisse la
 * place au compte réel de l'autre côté : la banque, sinon la caisse.
 * `movement` : motif du mouvement ou destination du virement.
 */
export function shownTransferCode(...movement: string[]) {
  return movement.some((t) => /^(versement banque |(vers|depuis) la banque )/i.test(t)) ? "521" : "571";
}

/**
 * Écriture de centralisation : la caisse face à chaque compte de contrepartie
 * (débit = crédit). De caisse à caisse, les mouvements s'annulent sur le compte
 * de caisse : ils n'y figurent pas.
 */
export function centralisation(cash: Account | null, byAccount: { account: Account | null; in: number; out: number }[], totalIn: number, totalOut: number) {
  const isCash = (a: Account | null) => !!a && a.code === cash?.code;
  const internal = byAccount.filter((t) => isCash(t.account));
  const lines = [
    { account: cash, debit: round(totalIn - internal.reduce((s, t) => s + t.in, 0)), credit: round(totalOut - internal.reduce((s, t) => s + t.out, 0)) },
    ...byAccount.filter((t) => !isCash(t.account)).map((t) => ({ account: t.account, debit: t.out, credit: t.in })),
  ].filter((l) => l.debit || l.credit);
  return {
    lines,
    debit: round(lines.reduce((s, l) => s + l.debit, 0)),
    credit: round(lines.reduce((s, l) => s + l.credit, 0)),
  };
}
