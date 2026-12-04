import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { connection } from "next/server";
import { ArrowLeft } from "lucide-react";
import { getSessionContext, scopeAgencyIds } from "@/lib/session";
import { getPrintDocument } from "@/lib/documents";
import { prisma } from "@/lib/prisma";
import { PrintDocument } from "@/components/print-document";
import { PrintButton } from "./print-button";

export const instant = false;

export default async function DocumentPrintPage({ params }: { params: Promise<{ id: string }> }) {
  await connection();
  const ctx = await getSessionContext();
  if (!ctx) redirect("/connexion");
  if (!ctx.can("sales", "view")) redirect("/dashboard");

  const { id } = await params;
  const data = await getPrintDocument(id, ctx.companyId!);
  if (!data) notFound();

  // Le document doit appartenir au périmètre d'agences autorisé.
  const agencyIds = scopeAgencyIds(ctx);
  if (agencyIds.length) {
    const docAgency = await prisma.salesDocument.findUnique({ where: { id }, select: { agencyId: true } });
    if (docAgency && !agencyIds.includes(docAgency.agencyId)) notFound();
  }

  return (
    <div>
      <div className="print-toolbar no-print">
        <Link href="/ventes" className="btn btn-secondary btn-sm" style={{ textDecoration: "none" }}>
          <ArrowLeft size={14} /> Retour aux ventes
        </Link>
        <span className="pt-title">{data.doc.typeLabel} {data.doc.reference} — aperçu A4 &amp; PDF</span>
        <PrintButton pdfUrl={`/api/documents/${data.doc.id}/pdf`} />
      </div>
      <PrintDocument data={data} />
    </div>
  );
}
