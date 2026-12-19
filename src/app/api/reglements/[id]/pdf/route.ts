import { NextResponse } from "next/server";
import { getSessionContext } from "@/lib/session";
import { pdfResponse } from "@/lib/pdf/pdf-response";
import { paymentReceipt } from "@/lib/payment-receipt";

// Reçu d'un règlement : ?kind=client (règlement ou avance) | fournisseur.

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getSessionContext();
  if (!ctx?.companyId) return NextResponse.json({ error: "Non authentifié." }, { status: 401 });
  const { id } = await params;
  const kind = new URL(request.url).searchParams.get("kind") === "fournisseur" ? "fournisseur" : "client";
  const receipt = await paymentReceipt(ctx, kind, id);
  if (!receipt) return NextResponse.json({ error: "Règlement introuvable dans votre périmètre." }, { status: 404 });
  return pdfResponse(receipt.buffer, `inline; filename="${receipt.filename}.pdf"`);
}
