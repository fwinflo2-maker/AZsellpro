import { getApiContext } from "@/lib/api-auth";
import { handleCorsPreflight, jsonWithCors } from "@/lib/cors";
import { reactivateDevice, revokeDevice } from "@/lib/sync-server";

export function OPTIONS(request: Request) {
  return handleCorsPreflight(request);
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const auth = await getApiContext(request);
  if (!auth.ok) {
    return jsonWithCors(request, { error: auth.error, code: auth.code }, { status: auth.status });
  }
  const { ctx } = auth;
  if (!ctx.companyId || !ctx.can("administration", "edit")) {
    return jsonWithCors(request, { error: "Droit administration:edit requis." }, { status: 403 });
  }

  const { id } = await context.params;
  let body: { reactivate?: boolean } = {};
  try {
    body = await request.json();
  } catch {
    body = {};
  }

  try {
    if (body.reactivate) {
      await reactivateDevice(ctx.companyId, id, ctx.dbUser?.id ?? null);
      return jsonWithCors(request, { ok: true, revoked: false });
    }
    await revokeDevice(ctx.companyId, id, ctx.dbUser?.id ?? null);
    return jsonWithCors(request, { ok: true, revoked: true });
  } catch (e) {
    return jsonWithCors(
      request,
      { error: e instanceof Error ? e.message : "Appareil introuvable." },
      { status: 404 },
    );
  }
}
