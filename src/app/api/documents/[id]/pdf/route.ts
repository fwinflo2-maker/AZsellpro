import { NextResponse } from "next/server";
import { getSessionContext, scopeAgencyIds } from "@/lib/session";
import { getPrintDocument } from "@/lib/documents";
import { generateDocumentPdfBuffer } from "@/lib/pdf/document-pdf";
import { prisma } from "@/lib/prisma";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const ctx = await getSessionContext();
  if (!ctx?.companyId) return NextResponse.json({ error: "Non authentifié." }, { status: 401 });
  if (!ctx.can("sales", "view")) return NextResponse.json({ error: "Accès refusé." }, { status: 403 });

  const { id } = await context.params;
  const agencyIds = scopeAgencyIds(ctx);
  if (agencyIds.length) {
    const docAgency = await prisma.salesDocument.findFirst({
      where: { id, companyId: ctx.companyId },
      select: { agencyId: true },
    });
    if (!docAgency) return NextResponse.json({ error: "Document introuvable." }, { status: 404 });
    if (!agencyIds.includes(docAgency.agencyId)) return NextResponse.json({ error: "Accès hors agence refusé." }, { status: 403 });
  }

  const data = await getPrintDocument(id, ctx.companyId);
  if (!data) return NextResponse.json({ error: "Document introuvable." }, { status: 404 });

  const buffer = await generateDocumentPdfBuffer(data);
  const url = new URL(request.url);
  const inline = url.searchParams.get("inline") === "1";
  const safeRef = data.doc.reference.replace(/[^\w-]+/g, "-");

  return new NextResponse(new Uint8Array(buffer), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="${safeRef}.pdf"`,
      "Cache-Control": "no-store",
    },
  });
}
