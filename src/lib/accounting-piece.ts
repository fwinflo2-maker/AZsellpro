// Pièces comptables en PDF : bon de caisse d'un mouvement (encaissement,
// décaissement) et pièce comptable d'une écriture du journal, tous secteurs
// (caisse, coffre, banque, ventes, achats, opérations diverses).

import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { movementParties } from "@/lib/cash-accounts";
import { amount, dateFr } from "@/lib/format";
import { generateExecutiveReportPdf, type ReportBlock, type ReportRowStyle } from "@/lib/pdf/report-pdf";
import { COFFRE_CODE, canUseCoffre } from "@/lib/coffre";
import { scopeAgencyIds, type SessionContext } from "@/lib/session";

/** Liste des pièces comptables : comptabilité (tous journaux), banque (BQ), trésorerie (CA + BQ). */
export function canSeePieces(ctx: SessionContext): boolean {
  return !!ctx.companyId && (ctx.can("accounting", "view") || ctx.can("bank", "view") || canUseCoffre(ctx));
}

/** Écritures visibles par le profil, à combiner aux filtres de recherche. */
export function pieceScope(ctx: SessionContext): Prisma.JournalEntryWhereInput {
  const and: Prisma.JournalEntryWhereInput[] = [{ companyId: ctx.companyId! }];
  if (!ctx.can("accounting", "view")) {
    and.push({ journal: { code: { in: canUseCoffre(ctx) ? ["CA", "BQ"] : ["BQ"] } } });
  }
  if (ctx.profile.scope !== "all") {
    and.push({ OR: [{ lines: { some: { agencyId: { in: scopeAgencyIds(ctx) } } } }, { lines: { every: { agencyId: null } } }] });
  }
  return { AND: and };
}

const entryInclude = {
  journal: { select: { code: true, label: true } },
  lines: { include: { account: { select: { code: true, label: true } } } },
} satisfies Prisma.JournalEntryInclude;
type Entry = Prisma.JournalEntryGetPayload<{ include: typeof entryInclude }>;

const money = (v: number) => (v ? amount(v) : "");

function entryBlock(e: Entry): ReportBlock {
  const lines = [...e.lines].sort((a, b) => Number(b.debit) - Number(a.debit));
  const debit = lines.reduce((s, l) => s + Number(l.debit), 0);
  const credit = lines.reduce((s, l) => s + Number(l.credit), 0);
  const rows = [
    ...lines.map((l) => [l.account.code, l.account.label, money(Number(l.debit)), money(Number(l.credit))]),
    ["", "TOTAL", amount(debit), amount(credit)],
  ];
  return {
    type: "table",
    title: e.label,
    subtitle: `Journal ${e.journal.code} — ${e.journal.label} · ${dateFr(e.entryDate)}${e.reference ? ` · ${e.reference}` : ""} · montants en FCFA`,
    headers: ["Compte", "Intitulé", "Débit", "Crédit"],
    widths: [13, 51, 18, 18],
    numericCols: [2, 3],
    rows,
    rowStyles: rows.map((_, i): ReportRowStyle => (i === rows.length - 1 ? "total" : "normal")),
  };
}

async function companyInfo(companyId: string) {
  const c = await prisma.company.findUnique({ where: { id: companyId } });
  if (!c) return null;
  return { name: c.name, legalForm: c.legalForm, taxId: c.taxId, rccm: c.rccm, address: c.address, phone: c.phone, email: c.email, logoUrl: c.logoUrl };
}

export interface PiecePdf { buffer: Buffer; filename: string }

/** Bon d'encaissement / de décaissement d'un mouvement de caisse. `null` : introuvable ou hors périmètre. */
export async function cashMovementPiece(ctx: SessionContext, id: string): Promise<PiecePdf | null> {
  const companyId = ctx.companyId;
  if (!companyId || !ctx.can("cash", "view")) return null;
  const m = await prisma.cashMovement.findFirst({
    where: { id, session: { register: { agency: { companyId } } } },
    include: { session: { include: { register: { include: { agency: { select: { name: true } } } } } } },
  });
  if (!m) return null;
  const register = m.session.register;
  if (register.code === COFFRE_CODE ? !canUseCoffre(ctx) : !scopeAgencyIds(ctx).includes(register.agencyId)) return null;
  const company = await companyInfo(companyId);
  if (!company) return null;

  const or: Prisma.JournalEntryWhereInput[] = [{ sourceId: m.id }];
  if (m.reference?.startsWith("VF-")) or.push({ sourceType: "cash_transfer", reference: m.reference });
  const found = await prisma.journalEntry.findMany({
    where: { companyId, OR: or },
    include: entryInclude,
    orderBy: { createdAt: "asc" },
    take: 6,
  });
  // Versement : seule l'écriture du côté de cette caisse (sortie ou réception) figure sur le bon.
  const side = m.reference?.startsWith("VF-") ? found.filter((e) => e.lines.some((l) => l.agencyId === register.agencyId && l.account.code !== "585")) : found;
  const entries = side.length ? side : found;
  const author = m.createdById ? await prisma.user.findUnique({ where: { id: m.createdById }, select: { name: true } }) : null;

  const out = m.direction === "OUT";
  const party = (await movementParties(companyId, [m.id])).get(m.id) ?? null;
  const title = out ? "BON DE DÉCAISSEMENT" : "BON D'ENCAISSEMENT";
  const number = m.reference?.startsWith("VF-") ? m.reference : `${out ? "BD" : "BE"}-${m.id.slice(-8).toUpperCase()}`;
  const buffer = await generateExecutiveReportPdf({
    company,
    title,
    subtitle: `${register.name} — ${register.agency.name}`,
    badge: number,
    editedBy: ctx.dbUser?.name ?? null,
    meta: [
      ["N° de pièce", number],
      ["Date", dateFr(m.createdAt)],
      ["Caisse", register.name],
      ["Agence", register.agency.name],
      ["Motif", m.reason ?? "—"],
      ...(out || party ? [[out ? "Bénéficiaire" : "Déposant", party ?? "—"] as [string, string]] : []),
      ["Saisi par", author?.name ?? "—"],
    ],
    kpis: [{ label: out ? "Montant décaissé" : "Montant encaissé", value: `${amount(Number(m.amount))} FCFA` }],
    blocks: entries.length
      ? entries.map(entryBlock)
      : [{ type: "callout", tone: "info", title: "Imputation comptable", body: "L'écriture de cette opération est portée par sa pièce d'origine (facture ou règlement)." }],
    signatures: out
      ? [{ role: "Le Caissier", name: author?.name }, { role: "Le Bénéficiaire", name: party }, "Le Comptable"]
      : [{ role: "Le Déposant", name: party }, { role: "Le Caissier", name: author?.name }, "Le Comptable"],
  });
  return { buffer, filename: number };
}

/** Pièce comptable d'une écriture du journal. `null` : introuvable ou hors périmètre. */
export async function journalEntryPiece(ctx: SessionContext, id: string): Promise<PiecePdf | null> {
  if (!ctx.companyId || !canSeePieces(ctx)) return null;
  const e = await prisma.journalEntry.findFirst({ where: { AND: [pieceScope(ctx), { id }] }, include: entryInclude });
  if (!e) return null;
  const company = await companyInfo(ctx.companyId);
  if (!company) return null;
  const author = e.createdById ? await prisma.user.findUnique({ where: { id: e.createdById }, select: { name: true } }) : null;
  const number = e.reference || `${e.journal.code}-${e.id.slice(-8).toUpperCase()}`;
  const total = e.lines.reduce((s, l) => s + Number(l.debit), 0);
  const buffer = await generateExecutiveReportPdf({
    company,
    title: "PIÈCE COMPTABLE",
    subtitle: e.label,
    badge: number,
    editedBy: ctx.dbUser?.name ?? null,
    confidential: true,
    meta: [
      ["N° de pièce", number],
      ["Date", dateFr(e.entryDate)],
      ["Journal", `${e.journal.code} — ${e.journal.label}`],
      ["Libellé", e.label],
      ["Saisie par", author?.name ?? "—"],
      ["Référentiel", "SYSCOHADA révisé"],
    ],
    kpis: [{ label: "Montant de la pièce", value: `${amount(total)} FCFA` }],
    blocks: [entryBlock(e)],
    signatures: [{ role: "Établi par", name: author?.name }, "Le Comptable", "Le Directeur"],
  });
  return { buffer, filename: number };
}
