const nfXof = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 0 });
const nfXof2 = new Intl.NumberFormat("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const nfPct = new Intl.NumberFormat("fr-FR", { style: "percent", maximumFractionDigits: 1 });
const nfDate = new Intl.DateTimeFormat("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric" });
const nfMonth = new Intl.DateTimeFormat("fr-FR", { month: "long", year: "numeric" });

export function fcfa(value: number, compact = false): string {
  if (compact && Math.abs(value) >= 1_000_000) {
    return `${(value / 1_000_000).toLocaleString("fr-FR", { maximumFractionDigits: 1 })} M`;
  }
  if (compact && Math.abs(value) >= 10_000) {
    return `${Math.round(value / 1000)} k`;
  }
  return `${nfXof.format(value)} FCFA`;
}

export function amount(value: number): string {
  return nfXof.format(value);
}

export function amount2(value: number): string {
  return nfXof2.format(value);
}

export function pct(value: number): string {
  return nfPct.format(value);
}

export function shortPct(ratio: number, points?: number): string {
  if (points !== undefined) return `${points > 0 ? "+" : ""}${points.toLocaleString("fr-FR")} pt`;
  const v = ratio * 100;
  return `${v > 0 ? "+" : ""}${v.toLocaleString("fr-FR", { maximumFractionDigits: 1 })} %`;
}

export function dateFr(value: Date | string): string {
  return nfDate.format(new Date(value));
}

export function monthFr(value: Date = new Date()): string {
  const s = nfMonth.format(value);
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** Date il y a N minutes — helper pour éviter les appels impurs dans les composants. */
export function minutesAgo(minutes: number): Date {
  return new Date(Date.now() - minutes * 60 * 1000);
}
