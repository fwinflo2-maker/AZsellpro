// Aperçu d'un document seul (sans menus), affiché dans la fenêtre d'aperçu.

import { notFound, redirect } from "next/navigation";
import { connection } from "next/server";
import { getSessionContext, scopeAgencyIds } from "@/lib/session";
import { getPrintDocument } from "@/lib/documents";
import { prisma } from "@/lib/prisma";
import { PrintDocument } from "@/components/print-document";
import { DocumentPrintControls } from "@/components/document-print-controls";

export const instant = false;

export default async function ApercuDocumentPage({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await connection();
  const ctx = await getSessionContext();
  if (!ctx) redirect("/connexion");
  if (!ctx.can("sales", "view")) notFound();

  const [{ id }, query] = await Promise.all([params, searchParams]);
  const format = query.format === "thermal" ? "thermal" : "a4";
  const data = await getPrintDocument(id, ctx.companyId!);
  if (!data) notFound();

  const agencyIds = scopeAgencyIds(ctx);
  if (agencyIds.length) {
    const doc = await prisma.salesDocument.findUnique({ where: { id }, select: { agencyId: true } });
    if (doc && !agencyIds.includes(doc.agencyId)) notFound();
  }

  return (
    <div>
      <div className="print-toolbar no-print">
        <span className="pt-title">{data.doc.typeLabel} {data.doc.reference} — {format === "thermal" ? "thermique 80 mm" : "A4"}</span>
        <DocumentPrintControls pdfUrl={`/api/documents/${data.doc.id}/pdf`} modeUrl={`/apercu/${data.doc.id}`} format={format} />
      </div>
      <PrintDocument data={data} format={format} />
    </div>
  );
}
