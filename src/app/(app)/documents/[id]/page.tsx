import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { connection } from "next/server";
import { FilePlus2 } from "lucide-react";
import { getSessionContext, scopeAgencyIds } from "@/lib/session";
import { getPrintDocument } from "@/lib/documents";
import { prisma } from "@/lib/prisma";
import { PrintDocument } from "@/components/print-document";
import { PrintButton } from "./print-button";

export const instant = false;

export default async function DocumentPrintPage({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await connection();
  const ctx = await getSessionContext();
  if (!ctx) redirect("/connexion");
  if (!ctx.can("sales", "view")) redirect("/dashboard");

  const [{ id }, query] = await Promise.all([params, searchParams]);
  const format = query.format === "thermal" ? "thermal" : "a4";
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
        {data.doc.type === "INVOICE" && ctx.can("sales", "create") && (
          <Link href="/ventes/factures/nouvelle" className="btn btn-secondary btn-sm" style={{ textDecoration: "none" }}>
            <FilePlus2 size={14} /> Nouvelle facture
          </Link>
        )}
        <span className="pt-title">{data.doc.typeLabel} {data.doc.reference} — aperçu {format === "thermal" ? "thermique 80 mm" : "A4"}</span>
        <PrintButton pdfUrl={`/api/documents/${data.doc.id}/pdf`} modeUrl={`/documents/${data.doc.id}`} format={format} />
      </div>
      <PrintDocument data={data} format={format} />
    </div>
  );
}
