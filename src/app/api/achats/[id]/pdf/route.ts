import { NextResponse } from "next/server";
import { getSessionContext, scopeAgencyIds } from "@/lib/session";
import { getPurchaseOrderPrintDocument, getSupplierInvoicePrintDocument } from "@/lib/documents";
import { generateDocumentPdfBuffer } from "@/lib/pdf/document-pdf";
import { prisma } from "@/lib/prisma";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const ctx = await getSessionContext();
  if (!ctx?.companyId) return NextResponse.json({ error: "Non authentifié." }, { status: 401 });
  if (!ctx.can("purchases", "view")) return NextResponse.json({ error: "Accès refusé." }, { status: 403 });

  const { id } = await context.params;
  const url = new URL(request.url);
  const kind = url.searchParams.get("kind") === "invoice" ? "invoice" : "order";
  const inline = url.searchParams.get("inline") === "1";
  const agencyIds = scopeAgencyIds(ctx);

  if (kind === "invoice") {
    const inv = await prisma.supplierInvoice.findFirst({
      where: { id, companyId: ctx.companyId },
      select: { agencyId: true },
    });
    if (!inv) return NextResponse.json({ error: "Facture fournisseur introuvable." }, { status: 404 });
    if (agencyIds.length && !agencyIds.includes(inv.agencyId)) {
      return NextResponse.json({ error: "Accès hors agence refusé." }, { status: 403 });
    }
    const data = await getSupplierInvoicePrintDocument(id, ctx.companyId);
    if (!data) return NextResponse.json({ error: "Facture fournisseur introuvable." }, { status: 404 });
    const buffer = await generateDocumentPdfBuffer(data);
    const safeRef = data.doc.reference.replace(/[^\w-]+/g, "-");
    return new NextResponse(new Uint8Array(buffer), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="${safeRef}.pdf"`,
        "Cache-Control": "no-store",
      },
    });
  }

  const order = await prisma.purchaseOrder.findFirst({
    where: { id, companyId: ctx.companyId },
    select: { agencyId: true },
  });
  if (!order) return NextResponse.json({ error: "Commande fournisseur introuvable." }, { status: 404 });
  if (agencyIds.length && !agencyIds.includes(order.agencyId)) {
    return NextResponse.json({ error: "Accès hors agence refusé." }, { status: 403 });
  }
  const data = await getPurchaseOrderPrintDocument(id, ctx.companyId);
  if (!data) return NextResponse.json({ error: "Commande fournisseur introuvable." }, { status: 404 });
  const buffer = await generateDocumentPdfBuffer(data);
  const safeRef = data.doc.reference.replace(/[^\w-]+/g, "-");
  return new NextResponse(new Uint8Array(buffer), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="${safeRef}.pdf"`,
      "Cache-Control": "no-store",
    },
  });
}
