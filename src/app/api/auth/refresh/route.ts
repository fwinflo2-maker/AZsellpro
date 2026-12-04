import { handleCorsPreflight, jsonWithCors } from "@/lib/cors";
import { ACCESS_TTL_SECONDS } from "@/lib/jwt";
import { checkRateLimit } from "@/lib/rate-limit";
import { rotateDeviceRefreshToken } from "@/lib/sync-server";

function clientIp(request: Request): string {
  const fwd = request.headers.get("x-forwarded-for");
  if (fwd) return fwd.split(",")[0].trim();
  return request.headers.get("x-real-ip") ?? "local";
}

export function OPTIONS(request: Request) {
  return handleCorsPreflight(request);
}

export async function POST(request: Request) {
  const rl = checkRateLimit(`refresh:${clientIp(request)}`, 30, 5 * 60_000);
  if (!rl.allowed) {
    return jsonWithCors(
      request,
      { error: "Trop de requêtes de rafraîchissement." },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSeconds) } },
    );
  }

  let body: { refreshToken?: string };
  try {
    body = await request.json();
  } catch {
    return jsonWithCors(request, { error: "Corps JSON invalide." }, { status: 400 });
  }

  const token = (body.refreshToken ?? "").trim();
  if (!token) {
    return jsonWithCors(request, { error: "refreshToken requis." }, { status: 400 });
  }

  const res = await rotateDeviceRefreshToken(token);
  if (!res.ok) {
    return jsonWithCors(request, { error: res.error, code: res.code }, { status: res.status });
  }

  return jsonWithCors(request, {
    ok: true,
    tokenType: "Bearer",
    expiresIn: ACCESS_TTL_SECONDS,
    deviceId: res.deviceId,
    accessToken: res.accessToken,
    refreshToken: res.refreshToken,
  });
}
