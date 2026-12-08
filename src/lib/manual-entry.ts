// Saisie manuelle d'écritures (« saisie par pièce » façon Sage) — SYSCOHADA.
//
// Règles :
//  • pièce équilibrée (Σ débit = Σ crédit), au moins deux lignes ;
//  • date couverte par un exercice OUVERT (contrôle de postJournalEntry) ;
//  • comptes de tiers (411…/419, 401…/409) : le tiers est OBLIGATOIRE — la
//    ligne est imputée sur son compte auxiliaire (4110001…) pour que balance
//    tiers, relevé et lettrage restent justes ;
//  • numéro de pièce automatique par journal si non saisi.

import { prisma } from "@/lib/prisma";
import { postJournalEntry } from "@/lib/accounting";
import { auxAccountCode, type TiersKind } from "@/lib/tiers-accounts";
import { nextReference } from "@/lib/refs";
import { logAudit } from "@/lib/audit";
import { CLIENT_ACCOUNT_PREFIXES, SUPPLIER_ACCOUNT_PREFIXES } from "@/lib/ohada-plan";

export interface ManualLineInput {
  accountCode: string;
  partyKind?: TiersKind | null;
  partyId?: string | null;
  label?: string;
  debit?: number;
  credit?: number;
}

export interface ManualEntryInput {
  journalCode: string;
  entryDate: string; // AAAA-MM-JJ
  reference?: string;
  label: string;
  agencyId?: string | null;
  lines: ManualLineInput[];
}

const r2 = (v: number) => Math.round(v * 100) / 100;

/** Le compte est-il un compte de tiers (client / fournisseur) ? */
export function tiersKindOfAccount(code: string): TiersKind | null {
  if (code.startsWith("419") || CLIENT_ACCOUNT_PREFIXES.some((p) => code.startsWith(p))) return "customer";
  if (code.startsWith("409") || SUPPLIER_ACCOUNT_PREFIXES.some((p) => code.startsWith(p))) return "supplier";
  return null;
}

export async function postManualEntry(scope: { companyId: string; userId: string | null }, input: ManualEntryInput) {
  const label = input.label.trim();
  if (!label) throw new Error("Libellé de la pièce obligatoire.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.entryDate)) throw new Error("Date invalide.");
  const entryDate = new Date(`${input.entryDate}T12:00:00`);
  const lines = input.lines
    .map((l) => ({ ...l, accountCode: l.accountCode.trim(), debit: r2(Number(l.debit) || 0), credit: r2(Number(l.credit) || 0) }))
    .filter((l) => l.accountCode && (l.debit > 0 || l.credit > 0));
  if (lines.length < 2) throw new Error("Une pièce comporte au moins deux lignes.");
  for (const l of lines) {
    if (l.debit > 0 && l.credit > 0) throw new Error(`Compte ${l.accountCode} : débit OU crédit, pas les deux.`);
  }
  const totD = r2(lines.reduce((s, l) => s + l.debit, 0));
  const totC = r2(lines.reduce((s, l) => s + l.credit, 0));
  if (Math.abs(totD - totC) > 0.005) throw new Error(`Pièce déséquilibrée : débit ${totD} ≠ crédit ${totC}.`);

  return prisma.$transaction(async (tx) => {
    const journal = await tx.journal.findFirst({ where: { companyId: scope.companyId, code: input.journalCode, isActive: true }, select: { code: true } });
    if (!journal) throw new Error(`Journal « ${input.journalCode} » introuvable.`);

    const resolved = [];
    for (const l of lines) {
      const kind = tiersKindOfAccount(l.accountCode);
      if (kind) {
        if (!l.partyId || l.partyKind !== kind) {
          throw new Error(`Compte ${l.accountCode} : choisissez le ${kind === "customer" ? "client" : "fournisseur"} (compte de tiers).`);
        }
        const exists = kind === "customer"
          ? await tx.customer.findFirst({ where: { id: l.partyId, companyId: scope.companyId }, select: { id: true } })
          : await tx.supplier.findFirst({ where: { id: l.partyId, companyId: scope.companyId }, select: { id: true } });
        if (!exists) throw new Error("Tiers introuvable.");
        // Collectif saisi (411, 401, 419…) → compte auxiliaire du tiers ; un
        // compte auxiliaire déjà saisi est conservé.
        const isCollective = l.accountCode.length <= 4;
        const code = isCollective ? await auxAccountCode(tx, scope.companyId, kind, l.partyId, l.accountCode) : l.accountCode;
        resolved.push({ accountCode: code, debit: l.debit || undefined, credit: l.credit || undefined, agencyId: input.agencyId ?? null });
      } else {
        resolved.push({ accountCode: l.accountCode, debit: l.debit || undefined, credit: l.credit || undefined, agencyId: input.agencyId ?? null });
      }
    }

    const reference = input.reference?.trim() || await nextReference(tx, scope.companyId, `PC-${journal.code}`, null, `${journal.code}-{year}-{number}`);
    const entry = await postJournalEntry(tx, {
      companyId: scope.companyId,
      journalCode: journal.code,
      entryDate,
      reference,
      label,
      sourceType: "manual",
      agencyId: input.agencyId ?? null,
      createdById: scope.userId,
      lines: resolved,
    });
    await logAudit({
      companyId: scope.companyId, userId: scope.userId, agencyId: input.agencyId ?? null,
      action: "create", entity: "journal_entry", entityId: entry.id,
      detail: `Saisie manuelle ${journal.code} ${reference} — ${label} (${totD} F)`,
    }, tx);
    return { id: entry.id, reference };
  });
}
