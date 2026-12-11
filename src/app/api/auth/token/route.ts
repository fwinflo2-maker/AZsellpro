import bcrypt from "bcryptjs";
import { prisma } from "@/lib/prisma";
import { checkLoginRestrictions, notifySecurity } from "@/lib/security";
import { verifyTotp, hashBackupCode } from "@/lib/totp";
import { checkRateLimit, peekRateLimit, resetRateLimit } from "@/lib/rate-limit";
import { handleCorsPreflight, jsonWithCors } from "@/lib/cors";
import { ACCESS_TTL_SECONDS } from "@/lib/jwt";
import { registerOrLoginDevice } from "@/lib/sync-server";
import { buildSessionProfile } from "@/lib/session-profile";
import { hiddenUser } from "@/lib/principal-admin";

const USER_INCLUDE = {
  role: { include: { permissions: true, specialRights: true } },
  agencies: { include: { agency: true, role: { include: { permissions: true, specialRights: true } } } },
  overrides: true,
  specialRightOverrides: true,
} as const;

function clientIp(request: Request): string | null {
  const fwd = request.headers.get("x-forwarded-for");
  if (fwd) return fwd.split(",")[0].trim();
  return request.headers.get("x-real-ip");
}

export function OPTIONS(request: Request) {
  return handleCorsPreflight(request);
}

export async function POST(request: Request) {
  let body: {
    email?: string;
    password?: string;
    code?: string;
    deviceName?: string;
    platform?: string;
    fingerprint?: string;
    agencyId?: string;
  };
  try {
    body = await request.json();
  } catch {
    return jsonWithCors(request, { error: "Corps JSON invalide." }, { status: 400 });
  }

  const email = (body.email ?? "").trim().toLowerCase();
  const password = body.password ?? "";
  const fingerprint = (body.fingerprint ?? "").trim();
  if (!email || !password || !fingerprint) {
    return jsonWithCors(request, { error: "email, password et fingerprint sont requis." }, { status: 400 });
  }

  const ip = clientIp(request);
  const limitKey = `token:${ip ?? "local"}:${email}`;
  const precheck = peekRateLimit(limitKey, 8, 10 * 60_000);
  if (!precheck.allowed) {
    return jsonWithCors(
      request,
      { error: `Trop de tentatives. Réessayez dans ${Math.ceil(precheck.retryAfterSeconds / 60)} min.` },
      { status: 429, headers: { "Retry-After": String(precheck.retryAfterSeconds) } },
    );
  }

  const user = await prisma.user.findUnique({ where: { email }, include: USER_INCLUDE });
  if (!user || !user.isActive || !user.companyId || !(await bcrypt.compare(password, user.passwordHash))) {
    checkRateLimit(limitKey, 8, 10 * 60_000);
    return jsonWithCors(request, { error: "Identifiants incorrects." }, { status: 401 });
  }

  const company = await prisma.company.findFirst({
    where: { id: user.companyId, isActive: true },
    select: { id: true, name: true, currency: true },
  });
  if (!company) {
    return jsonWithCors(request, { error: "Société désactivée." }, { status: 403 });
  }

  const restriction = checkLoginRestrictions(user, ip);
  if (restriction) {
    return jsonWithCors(request, { error: restriction }, { status: 403 });
  }

  if (user.totpEnabled && user.totpSecret) {
    const code = (body.code ?? "").trim();
    if (!code) {
      return jsonWithCors(request, { ok: false, twoFactorRequired: true }, { status: 202 });
    }
    let ok = verifyTotp(user.totpSecret, code);
    if (!ok && user.backupCodes) {
      const hashes = user.backupCodes as string[];
      const idx = hashes.indexOf(hashBackupCode(code));
      if (idx >= 0) {
        await prisma.user.update({
          where: { id: user.id },
          data: { backupCodes: hashes.filter((_, i) => i !== idx) },
        });
        ok = true;
      }
    }
    if (!ok) {
      checkRateLimit(limitKey, 8, 10 * 60_000);
      if ((await prisma.user.count({ where: { id: user.id, ...hiddenUser } })) > 0) {
        await notifySecurity(company.id, "failed_logins", "Échec 2FA sur poste Desktop", `${user.email} depuis ${ip ?? "IP inconnue"}`);
      }
      return jsonWithCors(request, { error: "Code 2FA invalide." }, { status: 401 });
    }
  }

  resetRateLimit(limitKey);

  const profile = buildSessionProfile(user as never);
  const linkedAgencies = user.agencies.map((ua) => ua.agency).filter((a) => a.isActive);
  const allAgencies = await prisma.agency.findMany({
    where: { companyId: company.id, isActive: true },
    select: { id: true, code: true, name: true, type: true },
  });
  const allowedAgencies = linkedAgencies.length > 0
    ? linkedAgencies.map((a) => ({ id: a.id, code: a.code, name: a.name, type: a.type }))
    : profile.scope === "all"
      ? allAgencies
      : [];

  let chosenAgencyId: string | null = null;
  if (body.agencyId && allowedAgencies.some((a) => a.id === body.agencyId)) {
    chosenAgencyId = body.agencyId;
  } else if (allowedAgencies.length > 0) {
    chosenAgencyId = allowedAgencies[0].id;
  }

  try {
    const issued = await registerOrLoginDevice({
      companyId: company.id,
      userId: user.id,
      agencyId: chosenAgencyId,
      deviceName: body.deviceName || "AZsellpro Desktop",
      platform: body.platform || "windows",
      fingerprint,
    });

    await prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });

    return jsonWithCors(request, {
      ok: true,
      tokenType: "Bearer",
      expiresIn: ACCESS_TTL_SECONDS,
      accessToken: issued.accessToken,
      refreshToken: issued.refreshToken,
      device: {
        id: issued.device.id,
        name: issued.device.name,
        platform: issued.device.platform,
        agencyId: issued.device.agencyId,
      },
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        mustChangePassword: user.mustChangePassword,
        role: profile.roleLabel,
        scope: profile.scope,
        permissions: profile.permissions,
      },
      company,
      agencies: allowedAgencies,
    });
  } catch (e) {
    return jsonWithCors(
      request,
      { error: e instanceof Error ? e.message : "Enregistrement de l'appareil refusé." },
      { status: 403 },
    );
  }
}
