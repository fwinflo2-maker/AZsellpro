import { NextResponse } from "next/server";
import { getSessionContext } from "@/lib/session";
import { readBackupFile } from "@/lib/backups";

// Téléchargement d'une sauvegarde JSON de l'entreprise (fenêtre « Données »).
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getSessionContext();
  if (!ctx?.companyId) return NextResponse.json({ error: "Non authentifié." }, { status: 401 });
  if (ctx.profile.scope === "agency" || !ctx.can("administration", "edit")) {
    return NextResponse.json({ error: "Accès refusé." }, { status: 403 });
  }
  const { id } = await params;
  const file = await readBackupFile(ctx.companyId, id);
  if (!file) return NextResponse.json({ error: "Fichier de sauvegarde introuvable sur le serveur." }, { status: 404 });
  return new NextResponse(new Uint8Array(file.content), {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Length": String(file.content.byteLength),
      "Content-Disposition": `attachment; filename="${file.fileName}"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
