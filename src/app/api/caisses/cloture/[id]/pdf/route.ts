import { NextResponse } from "next/server";
import { getSessionContext } from "@/lib/session";
import { pdfResponse } from "@/lib/pdf/pdf-response";
import { buildClosingPdf } from "@/lib/closing-pdf";

// Mouvements de clôture d'une session de caisse : /api/caisses/cloture/<id>/pdf

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getSessionContext();
  if (!ctx?.companyId) return NextResponse.json({ error: "Non authentifié." }, { status: 401 });
  if (!ctx.can("cash", "view")) return NextResponse.json({ error: "Accès refusé." }, { status: 403 });
  const { id } = await params;
  const buffer = await buildClosingPdf(ctx, id);
  if (!buffer) return NextResponse.json({ error: "Session de caisse introuvable." }, { status: 404 });
  return pdfResponse(buffer, `inline; filename="cloture-${id.slice(-8)}.pdf"`);
}
