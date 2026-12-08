// Aperçu d'un document seul (sans menus), affiché dans la fenêtre d'aperçu.

import { notFound, redirect } from "next/navigation";
import { connection } from "next/server";
import { getSessionContext, scopeAgencyIds } from "@/lib/session";
import { getPrintDocument } from "@/lib/documents";
import { prisma } from "@/lib/prisma";
import { PrintDocument } from "@/components/print-document";

export const instant = false;

export default async function ApercuDocumentPage({ params }: { params: Promise<{ id: string }> }) {
  await connection();
  const ctx = await getSessionContext();
  if (!ctx) redirect("/connexion");
  if (!ctx.can("sales", "view")) notFound();

  const { id } = await params;
  const data = await getPrintDocument(id, ctx.companyId!);
  if (!data) notFound();

  const agencyIds = scopeAgencyIds(ctx);
  if (agencyIds.length) {
    const doc = await prisma.salesDocument.findUnique({ where: { id }, select: { agencyId: true } });
    if (doc && !agencyIds.includes(doc.agencyId)) notFound();
  }

  return <PrintDocument data={data} />;
}
