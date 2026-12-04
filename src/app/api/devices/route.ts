import { getApiContext } from "@/lib/api-auth";
import { handleCorsPreflight, jsonWithCors } from "@/lib/cors";
import { listCompanyDevices, registerOrLoginDevice } from "@/lib/sync-server";

export function OPTIONS(request: Request) {
  return handleCorsPreflight(request);
}

export async function GET(request: Request) {
  const auth = await getApiContext(request);
  if (!auth.ok) {
    return jsonWithCors(request, { error: auth.error, code: auth.code }, { status: auth.status });
  }
  const { ctx } = auth;
  if (!ctx.companyId || !ctx.can("administration", "view")) {
    return jsonWithCors(request, { error: "Droit administration:view requis." }, { status: 403 });
  }
  const devices = await listCompanyDevices(ctx.companyId);
  return jsonWithCors(request, { ok: true, devices });
}

export async function POST(request: Request) {
  const auth = await getApiContext(request);
  if (!auth.ok) {
    return jsonWithCors(request, { error: auth.error, code: auth.code }, { status: auth.status });
  }
  const { ctx } = auth;
  if (!ctx.companyId || !ctx.dbUser) {
    return jsonWithCors(request, { error: "Session utilisateur requise." }, { status: 401 });
  }

  let body: { name?: string; platform?: string; fingerprint?: string; agencyId?: string };
  try {
    body = await request.json();
  } catch {
    return jsonWithCors(request, { error: "Corps JSON invalide." }, { status: 400 });
  }

  const fingerprint = (body.fingerprint ?? "").trim();
  if (!fingerprint) {
    return jsonWithCors(request, { error: "fingerprint requis." }, { status: 400 });
  }

  const agencyId =
    body.agencyId && ctx.agencyIds.includes(body.agencyId)
      ? body.agencyId
      : ctx.agency?.id ?? ctx.agencyIds[0] ?? null;

  try {
    const issued = await registerOrLoginDevice({
      companyId: ctx.companyId,
      userId: ctx.dbUser.id,
      agencyId,
      deviceName: body.name || "Poste Windows",
      platform: body.platform || "windows",
      fingerprint,
    });
    return jsonWithCors(request, {
      ok: true,
      device: {
        id: issued.device.id,
        name: issued.device.name,
        platform: issued.device.platform,
        agencyId: issued.device.agencyId,
      },
      accessToken: issued.accessToken,
      refreshToken: issued.refreshToken,
    });
  } catch (e) {
    return jsonWithCors(
      request,
      { error: e instanceof Error ? e.message : "Enregistrement refusé." },
      { status: 403 },
    );
  }
}
