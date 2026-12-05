export interface LettrageCandidate {
  id: string;
  reference: string | null;
  sourceType?: string | null;
  sourceId?: string | null;
  entryId?: string;
  debit: number;
  credit: number;
}

function indexToCode(index: number): string {
  // 0 → AA, 1 → AB, ..., 25 → AZ, 26 → BA, ..., 675 → ZZ, 676 → AAA...
  let n = index;
  if (n < 26 * 26) {
    const hi = Math.floor(n / 26);
    const lo = n % 26;
    return String.fromCharCode(65 + hi) + String.fromCharCode(65 + lo);
  }
  n -= 26 * 26;
  const a = Math.floor(n / (26 * 26)) % 26;
  const b = Math.floor(n / 26) % 26;
  const c = n % 26;
  return String.fromCharCode(65 + a) + String.fromCharCode(65 + b) + String.fromCharCode(65 + c);
}

export function nextLettrageCode(existingCodes: Iterable<string>): string {
  const used = new Set(existingCodes);
  let i = 0;
  while (used.has(indexToCode(i))) i += 1;
  return indexToCode(i);
}

/** Regroupe automatiquement des lignes non lettrées dont débit = crédit. */
export function matchAutoLettrageGroups(lines: LettrageCandidate[]): string[][] {
  const used = new Set<string>();
  const groups: string[][] = [];

  // Passe 1 : par référence normalisée (en regroupant EXT-REF avec REF)
  const byRef = new Map<string, LettrageCandidate[]>();
  for (const l of lines) {
    const raw = (l.reference ?? "").trim().toUpperCase();
    if (!raw) continue;
    const norm = raw.startsWith("EXT-") ? raw.slice(4) : raw;
    if (!norm) continue;
    const list = byRef.get(norm) ?? [];
    list.push(l);
    byRef.set(norm, list);
  }
  for (const list of byRef.values()) {
    if (list.length < 2) continue;
    let d = 0;
    let c = 0;
    for (const l of list) {
      d += l.debit;
      c += l.credit;
    }
    if (d > 0 && c > 0 && Math.abs(d - c) <= 0.01) {
      groups.push(list.map((l) => l.id));
      for (const l of list) used.add(l.id);
    }
  }

  // Passe 2 : appariement exact 1-pour-1 (débit == crédit) sur le reliquat
  const remaining = lines.filter((l) => !used.has(l.id));
  const debits = remaining.filter((l) => l.debit > 0.005 && l.credit <= 0.005);
  const credits = remaining.filter((l) => l.credit > 0.005 && l.debit <= 0.005);

  for (const d of debits) {
    if (used.has(d.id)) continue;
    const match = credits.find((c) => !used.has(c.id) && Math.abs(d.debit - c.credit) <= 0.01);
    if (match) {
      used.add(d.id);
      used.add(match.id);
      groups.push([d.id, match.id]);
    }
  }
  return groups;
}
