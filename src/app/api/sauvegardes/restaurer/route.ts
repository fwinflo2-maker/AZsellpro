import { NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { getSessionContext } from "@/lib/session";
import { restoreCompanyData } from "@/lib/data-restore";

// Restauration d'une sauvegarde : fichier JSON envoyé (multipart, champ `file`)
// ou sauvegarde déjà présente sur le serveur (`runId`). Route API plutôt
// qu'action serveur : les sauvegardes dépassent la limite des actions (8 Mo).
const MAX_BYTES = 200 * 1024 * 1024;

export async function POST(request: Request) {
  const ctx = await getSessionContext();
  if (!ctx?.companyId) return NextResponse.json({ ok: false, error: "Session expirée, reconnectez-vous." }, { status: 401 });
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return NextResponse.json({ ok: false, error: "Envoi du fichier interrompu, réessayez." }, { status: 400 });
  }
  const file = form.get("file");
  const runId = String(form.get("runId") ?? "");
  let content: string | undefined;
  if (file && typeof file !== "string" && file.size > 0) {
    if (file.size > MAX_BYTES) return NextResponse.json({ ok: false, error: "Fichier trop volumineux (200 Mo maximum)." }, { status: 413 });
    content = await file.text();
  } else if (!runId) {
    return NextResponse.json({ ok: false, error: "Choisissez un fichier de sauvegarde." }, { status: 400 });
  }
  const res = await restoreCompanyData(ctx, {
    content,
    runId: content == null ? runId : undefined,
    password: String(form.get("password") ?? ""),
    confirm: String(form.get("confirm") ?? ""),
  });
  if (res.ok) revalidatePath("/", "layout");
  return NextResponse.json(res, { status: res.ok ? 200 : 400 });
}
