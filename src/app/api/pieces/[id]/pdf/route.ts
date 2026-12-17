import { NextResponse } from "next/server";
import { getSessionContext } from "@/lib/session";
import { pdfResponse } from "@/lib/pdf/pdf-response";
import { cashMovementPiece, journalEntryPiece } from "@/lib/accounting-piece";

// Pièce comptable en PDF : ?source=mouvement (bon de caisse) ou ?source=ecriture.

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getSessionContext();
  if (!ctx?.companyId) return NextResponse.json({ error: "Non authentifié." }, { status: 401 });
  const { id } = await params;
  const source = new URL(request.url).searchParams.get("source");
  const piece = source === "mouvement" ? await cashMovementPiece(ctx, id) : await journalEntryPiece(ctx, id);
  if (!piece) return NextResponse.json({ error: "Pièce introuvable dans votre périmètre." }, { status: 404 });
  return pdfResponse(piece.buffer, `inline; filename="${piece.filename.replace(/[^\w-]+/g, "-")}.pdf"`);
}
