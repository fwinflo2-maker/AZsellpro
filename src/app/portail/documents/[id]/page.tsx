// Aperçu d'un document dans l'espace client : la feuille est affichée par la
// page elle-même, donc lisible sur tout appareil, même sans lecteur PDF.

import Link from "next/link";
import { connection } from "next/server";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft, Download } from "lucide-react";
import { getPortalContext, portalOwnsDocument } from "@/lib/customer-portal";
import { getPrintDocument } from "@/lib/documents";
import { PrintDocument } from "@/components/print-document";
import { PdfPreviewButton } from "@/components/pdf-preview-button";
import { PortalPrintButton } from "./print-button";

export const instant = false;

export default async function PortalDocumentPage({ params }: { params: Promise<{ id: string }> }) {
  await connection();
  const ctx = await getPortalContext();
  if (!ctx) redirect("/connexion");
  if (ctx.access.mustChange) redirect("/portail/mot-de-passe");
  const { id } = await params;
  if (!(await portalOwnsDocument(ctx.company.id, ctx.customer.id, id))) notFound();
  const data = await getPrintDocument(id, ctx.company.id);
  if (!data) notFound();
  const pdf = `/api/portail/documents/${id}/pdf`;
  const title = `${data.doc.typeLabel} ${data.doc.reference}`;

  return (
    <div style={{ padding: 16 }}>
      <div className="print-toolbar no-print">
        <Link href="/portail" className="btn btn-secondary btn-sm"><ArrowLeft size={14} /> Mon espace</Link>
        <span className="pt-title">{title}</span>
        <span style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <PortalPrintButton />
          <PdfPreviewButton url={pdf} title={title} className="btn btn-secondary btn-sm" />
          <a className="btn btn-primary btn-sm" href={pdf}><Download size={14} /> Télécharger le PDF</a>
        </span>
      </div>
      <PrintDocument data={data} />
    </div>
  );
}
