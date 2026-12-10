import { NextResponse } from "next/server";
import { pdfResponse } from "@/lib/pdf/pdf-response";
import { getSessionContext, scopeAgencyIds } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { dateFr } from "@/lib/format";
import { generateExecutiveReportPdf } from "@/lib/pdf/report-pdf";
import { TRANSFER_STATUS_LABEL } from "@/lib/transfers";

// Reçu de transfert de stock entre agences (accompagne la marchandise).

const qty = (v: number) => v.toLocaleString("fr-FR", { maximumFractionDigits: 3 });

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getSessionContext();
  if (!ctx?.companyId) return NextResponse.json({ error: "Non authentifié." }, { status: 401 });
  if (!ctx.can("stock", "view")) return NextResponse.json({ error: "Accès refusé." }, { status: 403 });
  const { id } = await params;
  const agencyIds = scopeAgencyIds(ctx);
  const t = await prisma.stockTransfer.findFirst({
    where: { id, companyId: ctx.companyId, OR: [{ sourceId: { in: agencyIds } }, { targetId: { in: agencyIds } }] },
    include: { lines: true, source: { select: { code: true, name: true } }, target: { select: { code: true, name: true } } },
  });
  if (!t) return NextResponse.json({ error: "Transfert introuvable." }, { status: 404 });
  const [company, items, users] = await Promise.all([
    prisma.company.findUnique({ where: { id: ctx.companyId } }),
    prisma.item.findMany({ where: { id: { in: t.lines.map((l) => l.itemId) }, companyId: ctx.companyId }, select: { id: true, sku: true, name: true } }),
    prisma.user.findMany({ where: { id: { in: [t.requestedById, t.validatedById].filter((v): v is string => Boolean(v)) } }, select: { id: true, name: true } }),
  ]);
  if (!company) return NextResponse.json({ error: "Introuvable." }, { status: 404 });

  const itemOf = new Map(items.map((i) => [i.id, i]));
  const userName = (uid: string | null) => users.find((u) => u.id === uid)?.name ?? "—";
  const received = t.status === "RECEIVED";
  const rows = t.lines.map((l) => [
    itemOf.get(l.itemId)?.sku ?? "—",
    itemOf.get(l.itemId)?.name ?? l.itemId,
    qty(Number(l.quantity)),
    received ? qty(Number(l.received)) : "",
  ]);
  const total = qty(t.lines.reduce((s, l) => s + Number(l.quantity), 0));
  const totalReceived = received ? qty(t.lines.reduce((s, l) => s + Number(l.received), 0)) : "";

  const buffer = await generateExecutiveReportPdf({
    company: {
      name: company.name, legalForm: company.legalForm, taxId: company.taxId, rccm: company.rccm,
      address: company.address, phone: company.phone, email: company.email, logoUrl: company.logoUrl,
    },
    title: "REÇU DE TRANSFERT",
    subtitle: t.reference,
    badge: dateFr(t.createdAt.toISOString()).toUpperCase(),
    editedBy: ctx.dbUser?.name ?? null,
    meta: [
      ["Référence", t.reference],
      ["Statut", TRANSFER_STATUS_LABEL[t.status]],
      ["Agence source", `${t.source.code} — ${t.source.name}`],
      ["Agence destinataire", `${t.target.code} — ${t.target.name}`],
      ["Demandé par", userName(t.requestedById)],
      ["Validé par", userName(t.validatedById)],
      ["Expédié le", t.shippedAt ? dateFr(t.shippedAt.toISOString()) : "—"],
      ["Reçu le", t.receivedAt ? dateFr(t.receivedAt.toISOString()) : "—"],
      ...(t.note ? [["Motif", t.note] as [string, string]] : []),
    ],
    blocks: [
      {
        type: "table",
        title: "Articles transférés",
        headers: ["Référence", "Article", "Qté envoyée", "Qté reçue"],
        widths: [18, 52, 15, 15],
        numericCols: [2, 3],
        rows: [...rows, ["", "TOTAL", total, totalReceived]],
        rowStyles: [...rows.map(() => "normal" as const), "total"],
      },
    ],
    signatures: ["L'expéditeur", "Le transporteur", "Le réceptionnaire"],
  });
  return pdfResponse(buffer, `inline; filename="transfert-${t.reference}.pdf"`);
}
