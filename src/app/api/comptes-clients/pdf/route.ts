import { NextResponse } from "next/server";
import { getSessionContext } from "@/lib/session";
import { canManageClientAccounts } from "@/lib/classic-home";
import { listClientAccounts } from "@/lib/client-accounts";
import { prisma } from "@/lib/prisma";
import { logAudit } from "@/lib/audit";
import { amount, dateFr } from "@/lib/format";
import { pdfResponse } from "@/lib/pdf/pdf-response";
import { generateExecutiveReportPdf, type ReportRowStyle } from "@/lib/pdf/report-pdf";

/** Liste des clients à imprimer : /api/comptes-clients/pdf?type=compte|comptoir (tous par défaut). */
export async function GET(request: Request) {
  const ctx = await getSessionContext();
  if (!ctx?.companyId) return NextResponse.json({ error: "Non authentifié." }, { status: 401 });
  if (!canManageClientAccounts(ctx)) return NextResponse.json({ error: "Accès refusé." }, { status: 403 });
  const type = new URL(request.url).searchParams.get("type");
  const kind = type === "compte" ? "customer" : type === "comptoir" ? "counter" : null;
  const [rows, company] = await Promise.all([
    listClientAccounts(ctx.companyId),
    prisma.company.findUnique({ where: { id: ctx.companyId } }),
  ]);
  if (!company) return NextResponse.json({ error: "Société introuvable." }, { status: 404 });
  const shown = rows.filter((r) => !kind || r.kind === kind);

  const sum = (pick: (r: (typeof shown)[number]) => number) => shown.reduce((s, r) => s + pick(r), 0);
  const owed = sum((r) => Math.max(0, -r.balance));
  const favour = sum((r) => Math.max(0, r.balance));
  const signed = (v: number) => (v > 0.005 ? `+ ${amount(v)}` : v < -0.005 ? `- ${amount(-v)}` : amount(0));
  const body: string[][] = [
    ...shown.map((r) => [
      r.code, r.name, r.phone ?? "", String(r.invoices), amount(r.purchases), amount(r.paid), amount(r.advances), signed(r.balance),
    ]),
    ["", `TOTAL — ${shown.length} client(s)`, "", String(sum((r) => r.invoices)), amount(sum((r) => r.purchases)), amount(sum((r) => r.paid)), amount(sum((r) => r.advances)), signed(favour - owed)],
  ];
  const styles: ReportRowStyle[] = body.map((_, i) => (i === body.length - 1 ? "total" : "normal"));
  const label = kind === "customer" ? "Clients en compte" : kind === "counter" ? "Clients comptoir" : "Tous les clients";
  await logAudit({ companyId: ctx.companyId, userId: ctx.dbUser?.id ?? null, action: "export", entity: "client_list", detail: `Liste des clients (${label})` });

  const buffer = await generateExecutiveReportPdf({
    company: {
      name: company.name, legalForm: company.legalForm, taxId: company.taxId, rccm: company.rccm,
      address: company.address, phone: company.phone, email: company.email, logoUrl: company.logoUrl,
    },
    title: "LISTE DES CLIENTS",
    subtitle: label,
    badge: `AU ${dateFr(new Date())}`,
    orientation: "landscape",
    editedBy: ctx.dbUser?.name ?? null,
    confidential: true,
    meta: [],
    kpis: [
      { label: "Clients", value: String(shown.length) },
      { label: "Achats", value: amount(sum((r) => r.purchases)) },
      { label: "Reste à encaisser", value: amount(owed) },
      { label: "Soldes en faveur des clients", value: amount(favour) },
    ],
    blocks: [{
      type: "table",
      title: label,
      subtitle: "Montants en FCFA. Solde : + en faveur du client, - restant dû.",
      headers: ["N° client", "Client", "Téléphone", "Factures", "Achats", "Réglé", "Avances", "Solde"],
      widths: [10, 26, 14, 8, 11, 11, 10, 11],
      numericCols: [3, 4, 5, 6, 7],
      rows: body,
      rowStyles: styles,
    }],
  });
  return pdfResponse(buffer, `inline; filename="liste-clients.pdf"`);
}
