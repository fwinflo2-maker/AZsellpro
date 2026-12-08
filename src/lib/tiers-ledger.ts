// Balance auxiliaire des tiers (SYSCOHADA révisé) — débit, crédit et solde par
// client (411…) ou fournisseur (401…), lus dans le grand livre comme la balance
// tiers de Sage. La somme des soldes auxiliaires retombe sur les collectifs de
// la balance générale : l'écart éventuel (`unattributed`) est exposé.
//
// Rattachement d'une ligne au tiers :
//  1. compte auxiliaire (4110001, 4010001…) → tiers via `aux.<kind>.<id>` ;
//  2. sinon (pièces antérieures restées sur le collectif) → via la pièce
//     d'origine (facture, avoir, règlement, retour, solde d'ouverture ;
//     extourne → pièce extournée).
// Les lignes sans tiers identifiable (OD manuelles sur le collectif) restent
// dans `unattributed`.

import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { auxAccountMap, type TiersKind } from "@/lib/tiers-accounts";
import { CLIENT_ACCOUNT_PREFIXES, SUPPLIER_ACCOUNT_PREFIXES } from "@/lib/ohada-plan";

export interface LedgerTotals { debit: number; credit: number }

export interface TiersLedger {
  byParty: Map<string, LedgerTotals>;
  /** Lignes du collectif non rattachées à un tiers (écart avec la balance générale). */
  unattributed: LedgerTotals;
  /** Total des comptes de tiers de la balance générale (contrôle). */
  general: LedgerTotals;
  /** Compte auxiliaire de chaque tiers (pour ouvrir son grand livre). */
  accountOf: Map<string, { id: string; code: string }>;
}

/** Préfixes du périmètre : collectifs du plan + 419 (clients créditeurs) / 409 (fournisseurs débiteurs). */
export function tiersPrefixes(kind: TiersKind): string[] {
  return kind === "customer" ? [...CLIENT_ACCOUNT_PREFIXES, "419"] : [...SUPPLIER_ACCOUNT_PREFIXES, "409"];
}

const DOC_TYPES: Record<TiersKind, string[]> = {
  customer: ["invoice", "credit_note"],
  supplier: ["supplier_invoice"],
};

export interface AttributedLine {
  partyId: string | null;
  debit: number;
  credit: number;
  lettrage: string | null;
  account: { id: string; code: string };
  entry: { id: string; entryDate: Date; reference: string | null; label: string; sourceType: string | null; sourceId: string | null; journal: { code: string } };
}

/** Lignes des comptes de tiers, chacune rattachée à son tiers (ou null). */
export async function attributedLines(
  companyId: string,
  kind: TiersKind,
  opts: { until?: Date; agencyIds?: string[] | null } = {},
) {
  const prefixes = tiersPrefixes(kind);
  const entryWhere: Prisma.JournalEntryWhereInput = { companyId, isPosted: true, ...(opts.until ? { entryDate: { lte: opts.until } } : {}) };
  const [auxMap, lines] = await Promise.all([
    auxAccountMap(companyId, kind),
    prisma.journalEntryLine.findMany({
      where: {
        account: { companyId, OR: prefixes.map((p) => ({ code: { startsWith: p } })) },
        entry: entryWhere,
        ...(opts.agencyIds ? { agencyId: { in: opts.agencyIds } } : {}),
      },
      select: {
        debit: true, credit: true, lettrage: true,
        account: { select: { id: true, code: true } },
        entry: { select: { id: true, entryDate: true, reference: true, label: true, sourceType: true, sourceId: true, journal: { select: { code: true } } } },
      },
    }),
  ]);
  const partyOfCode = new Map<string, string>();
  for (const [partyId, code] of auxMap) partyOfCode.set(code, partyId);
  const accountOf = new Map<string, { id: string; code: string }>();
  if (auxMap.size) {
    const accs = await prisma.account.findMany({ where: { companyId, code: { in: [...auxMap.values()] } }, select: { id: true, code: true } });
    const byCode = new Map(accs.map((a) => [a.code, a]));
    for (const [partyId, code] of auxMap) { const a = byCode.get(code); if (a) accountOf.set(partyId, a); }
  }

  const openingType = kind === "customer" ? "opening_customer" : "opening_supplier";
  const docTypes = DOC_TYPES[kind];
  const payType = kind === "customer" ? "payment" : "supplier_payment";

  // Pièces d'origine à résoudre (lignes posées sur un collectif).
  const docs = new Set<string>(), pays = new Set<string>(), orders = new Set<string>(), reversed = new Set<string>();
  const want = (type: string | null, id: string | null) => {
    if (!id) return;
    if (docTypes.includes(type ?? "")) docs.add(id);
    else if (type === payType) pays.add(id);
    else if (type === "purchase_return" && kind === "supplier") orders.add(id);
    else if (type === "extourne") reversed.add(id);
  };
  for (const l of lines) if (!partyOfCode.has(l.account.code)) want(l.entry.sourceType, l.entry.sourceId);
  const origins = reversed.size
    ? await prisma.journalEntry.findMany({ where: { id: { in: [...reversed] }, companyId }, select: { id: true, sourceType: true, sourceId: true } })
    : [];
  const originOf = new Map(origins.map((e) => [e.id, e]));
  for (const e of origins) if (e.sourceType !== "extourne") want(e.sourceType, e.sourceId);

  const owner = new Map<string, string>(); // id de pièce → tiers
  if (kind === "customer") {
    const [d, p] = await Promise.all([
      docs.size ? prisma.salesDocument.findMany({ where: { id: { in: [...docs] } }, select: { id: true, customerId: true } }) : [],
      pays.size ? prisma.customerPayment.findMany({ where: { id: { in: [...pays] } }, select: { id: true, customerId: true } }) : [],
    ]);
    for (const r of [...d, ...p]) owner.set(r.id, r.customerId);
  } else {
    const [d, p, o] = await Promise.all([
      docs.size ? prisma.supplierInvoice.findMany({ where: { id: { in: [...docs] } }, select: { id: true, supplierId: true } }) : [],
      pays.size ? prisma.supplierPayment.findMany({ where: { id: { in: [...pays] } }, select: { id: true, supplierId: true } }) : [],
      orders.size ? prisma.purchaseOrder.findMany({ where: { id: { in: [...orders] } }, select: { id: true, supplierId: true } }) : [],
    ]);
    for (const r of [...d, ...p, ...o]) owner.set(r.id, r.supplierId);
  }
  const resolve = (type: string | null, id: string | null, depth = 0): string | null => {
    if (!id) return null;
    if (type === openingType) return id;
    if (type === "extourne") { const o = originOf.get(id); return o && depth < 2 ? resolve(o.sourceType, o.sourceId, depth + 1) : null; }
    return owner.get(id) ?? null;
  };

  const out: AttributedLine[] = lines.map((l) => ({
    partyId: partyOfCode.get(l.account.code) ?? resolve(l.entry.sourceType, l.entry.sourceId),
    debit: Number(l.debit), credit: Number(l.credit), lettrage: l.lettrage,
    account: l.account, entry: l.entry,
  }));
  return { lines: out, accountOf };
}

export async function tiersLedger(
  companyId: string,
  kind: TiersKind,
  opts: { until?: Date; agencyIds?: string[] | null } = {},
): Promise<TiersLedger> {
  const { lines, accountOf } = await attributedLines(companyId, kind, opts);
  const byParty = new Map<string, LedgerTotals>();
  const unattributed: LedgerTotals = { debit: 0, credit: 0 };
  const general: LedgerTotals = { debit: 0, credit: 0 };
  for (const l of lines) {
    general.debit += l.debit; general.credit += l.credit;
    const t = l.partyId ? (byParty.get(l.partyId) ?? byParty.set(l.partyId, { debit: 0, credit: 0 }).get(l.partyId)!) : unattributed;
    t.debit += l.debit; t.credit += l.credit;
  }
  return { byParty, unattributed, general, accountOf };
}
