// Aperçu d'une facture fournisseur seule (sans menus), affiché dans la fenêtre d'aperçu.

import { notFound, redirect } from "next/navigation";
import { connection } from "next/server";
import { getSessionContext, scopeAgencyIds } from "@/lib/session";
import { getSupplierInvoicePrintDocument } from "@/lib/documents";
import { prisma } from "@/lib/prisma";
import { PrintDocument } from "@/components/print-document";
import { BackButton } from "@/components/back-button";
import { DocumentPrintControls } from "@/components/document-print-controls";

export const instant = false;

export default async function ApercuFactureAchatPage({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await connection();
  const ctx = await getSessionContext();
  if (!ctx) redirect("/connexion");
  if (!ctx.can("purchases", "view")) notFound();

  const [{ id }, query] = await Promise.all([params, searchParams]);
  const format = query.format === "thermal" ? "thermal" : "a4";
  const inv = await prisma.supplierInvoice.findFirst({ where: { id, companyId: ctx.companyId! }, select: { agencyId: true } });
  if (!inv) notFound();
  const agencyIds = scopeAgencyIds(ctx);
  if (agencyIds.length && !agencyIds.includes(inv.agencyId)) notFound();
  const data = await getSupplierInvoicePrintDocument(id, ctx.companyId!);
  if (!data) notFound();

  return (
    <div>
      <div className="print-toolbar no-print">
        <BackButton fallback="/achats/factures" />
        <span className="pt-title">Facture fournisseur {data.doc.reference} — aperçu {format === "thermal" ? "thermique 80 mm" : "A4"}</span>
        <DocumentPrintControls pdfUrl={`/api/achats/${id}/pdf?kind=invoice`} modeUrl={`/apercu/achat/${id}`} format={format} />
      </div>
      <PrintDocument data={data} showQr={false} format={format} />
    </div>
  );
}
