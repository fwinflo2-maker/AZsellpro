// PDF des mouvements de clôture d'une session de caisse : toutes les opérations,
// le comptage, l'écart et la destination du montant envoyé.

import { settleWaitingCounterReturns } from "@/lib/counter-refunds";
import { transferDestination } from "@/lib/transfer-label";
import { prisma } from "@/lib/prisma";
import { logAudit } from "@/lib/audit";
import { amount } from "@/lib/format";
import { generateExecutiveReportPdf, type ReportRowStyle } from "@/lib/pdf/report-pdf";
import { buildSessionStatement } from "@/lib/account-statement";
import { listCashTransfers } from "@/lib/cash-transfers";
import type { SessionContext } from "@/lib/session";

const STATUS = { pending: "à confirmer", verified: "réception confirmée", cancelled: "annulé" } as const;

/** `null` : session introuvable ou hors du périmètre. Session ouverte : situation provisoire. */
export async function buildClosingPdf(ctx: SessionContext, id: string): Promise<Buffer | null> {
  const companyId = ctx.companyId;
  if (!companyId) return null;
  await settleWaitingCounterReturns({ companyId, agencyIds: ctx.agencyIds, userId: ctx.dbUser?.id });
  const data = await buildSessionStatement(ctx, id);
  if (!data) return null;
  const company = await prisma.company.findUnique({ where: { id: companyId } });
  if (!company) return null;

  const agencyIds = ctx.agency ? [ctx.agency.id] : ctx.agencyIds;
  const sent = (await listCashTransfers(companyId, agencyIds)).filter((t) => t.sessionId === id).reverse();
  const destinations = sent.map((t) => {
    const to = transferDestination(t);
    return `${to} (${STATUS[t.status]})`;
  });
  await logAudit({ companyId: companyId, userId: ctx.dbUser?.id ?? null, action: "export", entity: "cash_session", entityId: id, detail: `PDF ${data.closed ? "de clôture" : "de situation"} ${data.register} du ${data.closedAt}` });

  const money = (v: number) => (v ? amount(v) : "");
  const body: string[][] = [
    ["", "", "", "Fond de caisse à l'ouverture", "", "", amount(data.opening)],
    ...data.lines.map((l) => [`${l.date}\n${l.time}`, l.type, l.number, [l.label, ...l.detail].join("\n"), money(l.debit), money(l.credit), amount(l.balance)]),
    ["", "", "", "TOTAUX · RESTE EN CAISSE", amount(data.totalDebit), amount(data.totalCredit), amount(data.closing)],
  ];
  const styles: ReportRowStyle[] = body.map((_, i) => (i === 0 ? "opening" : i === body.length - 1 ? "total" : "normal"));
  const buffer = await generateExecutiveReportPdf({
    company: {
      name: company.name, legalForm: company.legalForm, taxId: company.taxId, rccm: company.rccm,
      address: company.address, phone: company.phone, email: company.email, logoUrl: company.logoUrl,
    },
    title: data.closed ? "CLÔTURE DE CAISSE" : "SITUATION DE CAISSE",
    subtitle: data.accountName,
    badge: data.closed ? `CLÔTURÉE LE ${data.closedAt}` : `PROVISOIRE AU ${data.closedAt}`,
    orientation: "landscape",
    editedBy: ctx.dbUser?.name ?? null,
    confidential: true,
    meta: [
      ["Caisse", data.register],
      ["Agence", data.agencyName],
      ["Ouverture", data.openedAt],
      ["Clôture", data.closed ? data.closedAt : "Session en cours"],
      ["Clôturée par", data.closed ? data.closedByName ?? "—" : "—"],
      ["Montant envoyé à", destinations.join(" · ") || "Aucun envoi"],
    ],
    kpis: data.closed ? [
      { label: "Solde théorique", value: amount(data.theoretical) },
      { label: "Montant compté", value: amount(data.counted) },
      { label: "Écart", value: amount(data.variance) },
      { label: "Reste en caisse", value: amount(data.closing) },
    ] : [
      { label: "Fond d'ouverture", value: amount(data.opening) },
      { label: "Entrées", value: amount(data.totalDebit) },
      { label: "Sorties", value: amount(data.totalCredit) },
      { label: "Solde en caisse", value: amount(data.closing) },
    ],
    blocks: [{
      type: "table",
      title: "Mouvements de la session",
      subtitle: "Montants en FCFA",
      headers: ["Date", "Type", "N° pièce", "Désignation", "Entrée", "Sortie", "Solde"],
      widths: [10, 10, 13, 34, 11, 11, 11],
      numericCols: [4, 5, 6],
      rows: body,
      rowStyles: styles,
    }],
    signatures: ["La Caissière", "Le Comptable", "Le Directeur"],
  });
  return buffer;
}
