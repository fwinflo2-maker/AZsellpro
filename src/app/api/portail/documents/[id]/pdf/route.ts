import { pdfResponse } from "@/lib/pdf/pdf-response";
import { NextResponse } from "next/server";
import { DocStatus } from "@prisma/client";
import { accountScope, getPortalContext } from "@/lib/customer-portal";
import { getPrintDocument } from "@/lib/documents";
import { generateDocumentPdfBuffer } from "@/lib/pdf/document-pdf";
import { prisma } from "@/lib/prisma";

/** PDF d'un document du client connecté au portail (jamais ceux d'un autre client). */
export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const ctx = await getPortalContext();
  if (!ctx) return NextResponse.json({ error: "Non authentifié." }, { status: 401 });
  const { id } = await context.params;

  const scope = await accountScope(ctx.company.id, ctx.customer.id);
  const owned = await prisma.salesDocument.findFirst({
    where: {
      AND: [scope.documents, { id }],
      status: { in: [DocStatus.VALIDATED, DocStatus.PARTIALLY_PAID, DocStatus.PAID] },
    },
    select: { id: true },
  });
  if (!owned) return NextResponse.json({ error: "Document introuvable." }, { status: 404 });

  const data = await getPrintDocument(id, ctx.company.id);
  if (!data) return NextResponse.json({ error: "Document introuvable." }, { status: 404 });
  const buffer = await generateDocumentPdfBuffer(data);
  return pdfResponse(buffer, `attachment; filename="${data.doc.reference.replace(/[^\w-]+/g, "-")}.pdf"`);
}
