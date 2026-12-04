import { getApiContext } from "@/lib/api-auth";
import { handleCorsPreflight, jsonWithCors } from "@/lib/cors";
import { prisma } from "@/lib/prisma";
import { allocateNumberRange } from "@/lib/sync-server";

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

  let body: { deviceId?: string; agencyId?: string; docType?: string; fiscalYear?: number; blockSize?: number };
  try {
    body = await request.json();
  } catch {
    return jsonWithCors(request, { error: "Corps JSON invalide." }, { status: 400 });
  }

  const deviceId = ctx.deviceId ?? body.deviceId?.trim() ?? "";
  if (!deviceId) {
    return jsonWithCors(request, { error: "deviceId requis." }, { status: 400 });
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

  const agencyId = body.agencyId?.trim() || ctx.agency?.id || ctx.agencyIds[0] || "";
  if (!agencyId || !ctx.agencyIds.includes(agencyId)) {
    return jsonWithCors(request, { error: "Agence non autorisée." }, { status: 403 });
  }

  const docType = (body.docType ?? "POS").trim();
  const fiscalYear = Number.isFinite(body.fiscalYear) ? Number(body.fiscalYear) : new Date().getFullYear();

  const range = await allocateNumberRange({
    companyId: ctx.companyId,
    agencyId,
    deviceId,
    docType,
    fiscalYear,
    blockSize: body.blockSize,
  });

  return jsonWithCors(request, { ok: true, range });
}
