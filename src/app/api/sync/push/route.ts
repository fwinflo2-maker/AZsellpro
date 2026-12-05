import { getApiContext } from "@/lib/api-auth";
import { handleCorsPreflight, jsonWithCors } from "@/lib/cors";
import { prisma } from "@/lib/prisma";
import { pushSyncOperations } from "@/lib/sync-server";

export function OPTIONS(request: Request) {
  return handleCorsPreflight(request);
}

export async function POST(request: Request) {
  const auth = await getApiContext(request);
  if (!auth.ok) {
    return jsonWithCors(request, { error: auth.error, code: auth.code }, { status: auth.status });
  }
  const { ctx } = auth;
  if (!ctx.companyId || !ctx.dbUser) {
    return jsonWithCors(request, { error: "Authentification requise." }, { status: 401 });
  }

  let body: { deviceId?: string; operations?: unknown[] };
  try {
    body = await request.json();
  } catch {
    return jsonWithCors(request, { error: "Corps JSON invalide." }, { status: 400 });
  }

  const deviceId = ctx.deviceId ?? body.deviceId?.trim() ?? "";
  if (!deviceId) {
    return jsonWithCors(request, { error: "deviceId requis pour la synchronisation." }, { status: 400 });
  }

  if (!ctx.deviceId) {
    const dev = await prisma.device.findFirst({
      where: { id: deviceId, companyId: ctx.companyId, userId: ctx.dbUser.id, revokedAt: null },
      select: { id: true },
    });
    if (!dev) {
      return jsonWithCors(request, { error: "Appareil invalide ou révoqué.", code: "DEVICE_REVOKED" }, { status: 403 });
    }
  }

  if (!Array.isArray(body.operations)) {
    return jsonWithCors(request, { error: "operations[] tableau requis." }, { status: 400 });
  }

  try {
    const out = await pushSyncOperations({
      companyId: ctx.companyId,
      deviceId,
      userId: ctx.dbUser.id,
      allowedAgencyIds: ctx.agencyIds,
      defaultAgencyId: ctx.agency?.id ?? ctx.agencyIds[0] ?? null,
      operations: body.operations,
    });
    return jsonWithCors(request, { ok: true, ...out });
  } catch (e) {
    return jsonWithCors(
      request,
      { error: e instanceof Error ? e.message : "Erreur de synchronisation." },
      { status: 400 },
    );
  }
}
