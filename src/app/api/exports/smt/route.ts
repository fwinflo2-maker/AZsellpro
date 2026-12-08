import { NextResponse } from "next/server";
import { getSessionContext } from "@/lib/session";
import { buildXlsx } from "@/lib/xlsx-writer";
import { smtBook } from "@/lib/smt";
import { dateFr } from "@/lib/format";

// Export Excel du livre des recettes et des dépenses (SMT) : ?du=&au=
export async function GET(request: Request) {
  const ctx = await getSessionContext();
  if (!ctx?.companyId) return NextResponse.json({ error: "Non authentifié." }, { status: 401 });
  if (!ctx.can("accounting", "view")) return NextResponse.json({ error: "Accès refusé." }, { status: 403 });
  const url = new URL(request.url);
  const iso = /^\d{4}-\d{2}-\d{2}$/;
  const du = url.searchParams.get("du") ?? "", au = url.searchParams.get("au") ?? "";
  if (!iso.test(du) || !iso.test(au)) return NextResponse.json({ error: "Période invalide." }, { status: 400 });
  const book = await smtBook(ctx.companyId, new Date(`${du}T00:00:00`), new Date(`${au}T23:59:59`));
  let bal = 0;
  const rows: (string | number | null)[][] = [["Date", "Journal", "Pièce", "Libellé", "Trésorerie", "Rubrique", "Contrepartie", "Recette", "Dépense", "Cumul"]];
  for (const b of book) {
    bal += b.receipt - b.expense;
    rows.push([dateFr(b.date), b.journal, b.reference, b.label, b.treasury, b.category, b.counterpart, b.receipt || null, b.expense || null, Math.round(bal)]);
  }
  const body = buildXlsx("Recettes-depenses", rows);
  return new NextResponse(new Uint8Array(body), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="livre-recettes-depenses-${du}-${au}.xlsx"`,
      "Cache-Control": "no-store",
    },
  });
}
