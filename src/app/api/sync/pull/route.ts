import { getApiContext } from "@/lib/api-auth";
import { handleCorsPreflight, jsonWithCors } from "@/lib/cors";
import { pullSyncDelta } from "@/lib/sync-server";

export function OPTIONS(request: Request) {
  return handleCorsPreflight(request);
}

export async function GET(request: Request) {
  const auth = await getApiContext(request);
  if (!auth.ok) {
    return jsonWithCors(request, { error: auth.error, code: auth.code }, { status: auth.status });
  }
  const { ctx } = auth;
  if (!ctx.companyId) {
    return jsonWithCors(request, { error: "Société manquante." }, { status: 403 });
  }
  if (!ctx.agencyIds.length) {
    return jsonWithCors(request, { error: "Aucune agence autorisée." }, { status: 403 });
  }

  const url = new URL(request.url);
  const sinceParam = url.searchParams.get("since");
  let since: Date | null = null;
  if (sinceParam) {
    const d = new Date(sinceParam);
    if (Number.isNaN(d.getTime())) {
      return jsonWithCors(request, { error: "Paramètre since invalide (ISO-8601 attendu)." }, { status: 400 });
    }
    since = d;
  }
  const limitParam = Number(url.searchParams.get("limit") ?? 200);

  const delta = await pullSyncDelta({
    companyId: ctx.companyId,
    agencyIds: ctx.agencyIds,
    since,
    limit: Number.isFinite(limitParam) ? limitParam : 200,
    deviceId: ctx.deviceId,
  });

  return jsonWithCors(request, { ok: true, ...delta });
}
