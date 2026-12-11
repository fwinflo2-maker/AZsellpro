// PDF des mouvements de clôture d'une session de caisse : toutes les opérations,
// le comptage, l'écart et la destination du montant envoyé.

import { prisma } from "@/lib/prisma";
import { logAudit } from "@/lib/audit";
import { amount } from "@/lib/format";
import { generateExecutiveReportPdf, type ReportRowStyle } from "@/lib/pdf/report-pdf";
import { buildSessionStatement } from "@/lib/account-statement";
import { listCashTransfers } from "@/lib/cash-transfers";
import type { SessionContext } from "@/lib/session";

const STATUS = { pending: "à confirmer", verified: "réception confirmée", cancelled: "annulé" } as const;

/** `null` : session introuvable, non clôturée ou hors du périmètre. */
export async function buildClosingPdf(ctx: SessionContext, id: string): Promise<Buffer | null> {
  const companyId = ctx.companyId;
  if (!companyId) return null;
  const data = await buildSessionStatement(ctx, id);
  if (!data) return null;
  const company = await prisma.company.findUnique({ where: { id: companyId } });
  if (!company) return null;

  const agencyIds = ctx.agency ? [ctx.agency.id] : ctx.agencyIds;
  const sent = (await listCashTransfers(companyId, agencyIds)).filter((t) => t.sessionId === id).reverse();
  const destinations = sent.map((t) => {
    const to = t.destination === "bank" ? `Banque ${t.bankName ?? ""}` : t.destination === "agency" ? `Agence ${t.targetAgencyName ?? ""}` : "Siège";
    return `${to} (${STATUS[t.status]})`;
  });
  await logAudit({ companyId: companyId, userId: ctx.dbUser?.id ?? null, action: "export", entity: "cash_session", entityId: id, detail: `PDF de clôture ${data.register} du ${data.closedAt}` });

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
    title: "CLÔTURE DE CAISSE",
    subtitle: data.accountName,
    badge: `CLÔTURÉE LE ${data.closedAt}`,
    orientation: "landscape",
    editedBy: ctx.dbUser?.name ?? null,
    confidential: true,
    meta: [
      ["Caisse", data.register],
      ["Agence", data.agencyName],
      ["Ouverture", data.openedAt],
      ["Clôture", data.closedAt],
      ["Clôturée par", data.closedByName ?? "—"],
      ["Montant envoyé à", destinations.join(" · ") || "Aucun envoi"],
    ],
    kpis: [
      { label: "Solde théorique", value: amount(data.theoretical) },
      { label: "Montant compté", value: amount(data.counted) },
      { label: "Écart", value: amount(data.variance) },
      { label: "Reste en caisse", value: amount(data.closing) },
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
