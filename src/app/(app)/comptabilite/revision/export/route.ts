import { NextResponse } from "next/server";
import { getSessionContext } from "@/lib/session";
import { listFindings } from "@/lib/revision/store";

/** Export CSV des anomalies de révision (auditeur / contrôleur). */
export async function GET(request: Request) {
  const ctx = await getSessionContext();
  if (!ctx) return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  if (!ctx.can("accounting", "export") && !ctx.can("reports", "export")) {
    return NextResponse.json({ error: "Export non autorisé" }, { status: 403 });
  }

  const url = new URL(request.url);
  const status = url.searchParams.get("status") ?? undefined;
  const findings = await listFindings(ctx.companyId!, { status, take: 2000 });

  const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const header = ["Contrôle", "Gravité", "Message", "Statut", "Commentaire", "Cible", "Détectée le"];
  const rows = findings.map((f) => [
    f.checkCode, f.severity, f.message, f.status, f.comment ?? "",
    f.entityType ? `${f.entityType}:${f.entityId ?? ""}` : "",
    f.createdAt.toISOString().slice(0, 10),
  ]);
  const csv = "\uFEFF" + [header, ...rows].map((r) => r.map(esc).join(";")).join("\n");

  return new NextResponse(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="revision-${new Date().toISOString().slice(0, 10)}.csv"`,
    },
  });
}
