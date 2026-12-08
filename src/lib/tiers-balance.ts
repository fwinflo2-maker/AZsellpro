// Balance des tiers (fenêtre « Créances / Dettes » et ses exports) :
// une ligne par client ou fournisseur avec total débit, total crédit et solde
// ventilé en colonne débitrice / créditrice — présentation de la balance
// auxiliaire Sage, au plan SYSCOHADA révisé.

import { prisma } from "@/lib/prisma";
import type { SessionContext } from "@/lib/session";
import { tiersLedger } from "@/lib/tiers-ledger";
import type { TiersKind } from "@/lib/tiers-accounts";

export interface TiersBalanceRow {
  id: string;
  code: string;
  name: string;
  account: string | null;
  accountId: string | null;
  phone: string | null;
  isActive: boolean;
  debit: number;
  credit: number;
  /** Solde débiteur (débit − crédit > 0), sinon 0. */
  soldeD: number;
  /** Solde créditeur (crédit − débit > 0), sinon 0. */
  soldeC: number;
  /** Client créditeur (→ 419) ou fournisseur débiteur (→ 409). */
  abnormal: boolean;
}

export interface TiersBalance {
  kind: TiersKind;
  until: Date;
  rows: TiersBalanceRow[];
  totals: { debit: number; credit: number; soldeD: number; soldeC: number };
  unattributed: { debit: number; credit: number };
  general: { debit: number; credit: number };
  /** Solde rattaché à un tiers introuvable (doit être nul). */
  gap: number;
}

const r2 = (v: number) => Math.round(v * 100) / 100;

/** Le module donne-t-il accès à la balance de ce type de tiers ? */
export function canSeeTiersBalance(ctx: SessionContext, kind: TiersKind): boolean {
  if (ctx.can("accounting", "view") || ctx.can("tiers", "view")) return true;
  return kind === "customer" ? ctx.can("sales", "view") : ctx.can("purchases", "view");
}

export function parseUntil(raw: string | null | undefined): Date {
  if (raw && /^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    const d = new Date(`${raw}T23:59:59`);
    if (!Number.isNaN(d.getTime())) return d;
  }
  const now = new Date();
  now.setHours(23, 59, 59, 999);
  return now;
}

export async function buildTiersBalance(
  ctx: SessionContext,
  kind: TiersKind,
  opts: { until: Date; q?: string; all?: boolean },
): Promise<TiersBalance> {
  const companyId = ctx.companyId!;
  // Profil d'agence : seules les écritures de son agence.
  const agencyIds = ctx.agency ? [ctx.agency.id] : null;
  const [ledger, parties] = await Promise.all([
    tiersLedger(companyId, kind, { until: opts.until, agencyIds }),
    kind === "customer"
      ? prisma.customer.findMany({ where: { companyId }, select: { id: true, code: true, name: true, phone: true, isActive: true }, orderBy: { name: "asc" } })
      : prisma.supplier.findMany({ where: { companyId }, select: { id: true, code: true, name: true, phone: true, isActive: true }, orderBy: { name: "asc" } }),
  ]);

  const q = (opts.q ?? "").trim().toLowerCase();
  const rows: TiersBalanceRow[] = [];
  for (const p of parties) {
    const t = ledger.byParty.get(p.id) ?? { debit: 0, credit: 0 };
    const debit = r2(t.debit), credit = r2(t.credit);
    if (!opts.all && debit === 0 && credit === 0) continue;
    const acc = ledger.accountOf.get(p.id) ?? null;
    if (q && !p.name.toLowerCase().includes(q) && !p.code.toLowerCase().includes(q) && !(acc?.code ?? "").includes(q) && !(p.phone ?? "").includes(q)) continue;
    const bal = r2(debit - credit);
    rows.push({
      id: p.id, code: p.code, name: p.name, phone: p.phone, isActive: p.isActive,
      account: acc?.code ?? null, accountId: acc?.id ?? null,
      debit, credit,
      soldeD: bal > 0 ? bal : 0,
      soldeC: bal < 0 ? -bal : 0,
      abnormal: kind === "customer" ? bal < 0 : bal > 0,
    });
  }
  rows.sort((a, b) => (a.account ?? "z").localeCompare(b.account ?? "z") || a.name.localeCompare(b.name));

  const totals = rows.reduce(
    (s, r) => ({ debit: s.debit + r.debit, credit: s.credit + r.credit, soldeD: s.soldeD + r.soldeD, soldeC: s.soldeC + r.soldeC }),
    { debit: 0, credit: 0, soldeD: 0, soldeC: 0 },
  );
  const unattributed = { debit: r2(ledger.unattributed.debit), credit: r2(ledger.unattributed.credit) };
  const general = { debit: r2(ledger.general.debit), credit: r2(ledger.general.credit) };
  // Écart : mouvements rattachés à un tiers absent de la liste (fiche supprimée).
  const known = new Set(parties.map((p) => p.id));
  let gap = 0;
  for (const [id, t] of ledger.byParty) if (!known.has(id)) gap += t.debit - t.credit;
  gap = r2(gap);
  return {
    kind, until: opts.until, rows,
    totals: { debit: r2(totals.debit), credit: r2(totals.credit), soldeD: r2(totals.soldeD), soldeC: r2(totals.soldeC) },
    unattributed, general, gap,
  };
}
