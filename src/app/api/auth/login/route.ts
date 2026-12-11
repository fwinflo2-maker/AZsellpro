import { NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import {
  COOKIE_2FA, COOKIE_PORTAL, COOKIE_PROFILE, COOKIE_SESSION, MAX_AGE, PORTAL_MAX_AGE,
  profileCookieValue, signPortalSession, signSession, signTwoFactorTicket, verifyTwoFactorTicket,
} from "@/lib/auth";
import { authenticatePortal } from "@/lib/customer-portal";
import { prisma } from "@/lib/prisma";
import { buildSessionProfile } from "@/lib/session-profile";
import {
  checkLoginRestrictions, createUserSession, getPasswordPolicy,
  passwordExpired, recentFailedLogins, notifySecurity,
} from "@/lib/security";
import { verifyTotp, hashBackupCode } from "@/lib/totp";
import { COOKIE_SUPERADMIN, createSuperAdminSession, signSuperAdminSession } from "@/lib/superadmin";
import { checkRateLimit, peekRateLimit, resetRateLimit } from "@/lib/rate-limit";
import { PRINCIPAL_AUDIT_ENTITY, PRINCIPAL_ROLE_NAME } from "@/lib/principal-admin";

const USER_INCLUDE = {
  role: { include: { permissions: true, specialRights: true } },
  agencies: { include: { agency: true, role: { include: { permissions: true, specialRights: true } } } },
  overrides: true,
  specialRightOverrides: true,
} as const;
const SUPERADMIN_MAX_AGE = 60 * 60 * 8;

function clientIp(request: Request): string | null {
  const fwd = request.headers.get("x-forwarded-for");
  if (fwd) return fwd.split(",")[0].trim();
  return request.headers.get("x-real-ip");
}

function clientUa(request: Request): string | null {
  return request.headers.get("user-agent");
}

async function isPrincipalLogin(email: string) {
  return (await prisma.user.count({ where: { email: email.trim().toLowerCase(), role: { name: PRINCIPAL_ROLE_NAME } } })) > 0;
}

async function auditLogin(companyId: string | null, email: string, ok: boolean, detail?: string, meta?: { ip?: string | null; userAgent?: string | null }) {
  try {
    const company = companyId
      ? { id: companyId }
      : await prisma.company.findFirst({ select: { id: true } });
    if (!company) return;
    const { logAudit } = await import("@/lib/audit");
    await logAudit({
      companyId: company.id,
      action: ok ? "login" : "login_failed",
      entity: (await isPrincipalLogin(email)) ? PRINCIPAL_AUDIT_ENTITY : "user",
      detail: `${email}${detail ? ` — ${detail}` : ""}`,
      ip: meta?.ip ?? null,
      userAgent: meta?.userAgent ?? null,
    });
  } catch {
    // ne jamais bloquer l'authentification sur l'audit
  }
}

async function issueSession(userId: string, request: Request) {
  const session = await createUserSession(userId, { ip: clientIp(request), userAgent: clientUa(request) });
  const user = await prisma.user.findUnique({ where: { id: userId }, include: USER_INCLUDE });
  if (!user || !user.companyId) {
    return NextResponse.json({ error: "Utilisateur introuvable." }, { status: 401 });
  }
  const profile = buildSessionProfile(user as never);
  const res = NextResponse.json({
    ok: true,
    mustChangePassword: user.mustChangePassword,
    profile: { name: profile.name, roleLabel: profile.roleLabel, agencyName: profile.agencyName, scope: profile.scope, permissions: profile.permissions },
  });
  const opts = {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: process.env.NODE_ENV === "production",
    maxAge: MAX_AGE,
    path: "/",
  };
  res.cookies.set(COOKIE_SESSION, signSession(user.id, session.id), opts);
  res.cookies.set(COOKIE_PROFILE, profileCookieValue(profile), { ...opts, httpOnly: false });
  return res;
}

/** Étape 2 : vérification du code TOTP ou d'un code de secours. */
async function handleTwoFactor(request: Request, body: { ticket?: string; code?: string }) {
  const cookieTicket = request.headers.get("cookie")?.match(new RegExp(`${COOKIE_2FA}=([^;]+)`))?.[1];
  const userId = verifyTwoFactorTicket(body.ticket ?? cookieTicket);
  if (!userId) return NextResponse.json({ error: "Session de vérification expirée, reconnectez-vous." }, { status: 401 });
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user?.isActive || !user.totpEnabled || !user.totpSecret) {
    return NextResponse.json({ error: "Double authentification non configurée." }, { status: 400 });
  }
  const code = (body.code ?? "").trim();
  let ok = verifyTotp(user.totpSecret, code);
  let usedBackup = false;
  if (!ok && user.backupCodes) {
    const hashes = user.backupCodes as string[];
    const idx = hashes.indexOf(hashBackupCode(code));
    if (idx >= 0) {
      // Code de secours à usage unique : on le consomme.
      const rest = hashes.filter((_, i) => i !== idx);
      await prisma.user.update({ where: { id: user.id }, data: { backupCodes: rest } });
      ok = true;
      usedBackup = true;
    }
  }
  if (!ok) {
    await auditLogin(user.companyId, user.email, false, "code 2FA invalide", { ip: clientIp(request), userAgent: clientUa(request) });
    return NextResponse.json({ error: "Code invalide. Vérifiez votre application d'authentification." }, { status: 401 });
  }
  const { logAudit } = await import("@/lib/audit");
  await logAudit({
    companyId: user.companyId, userId: user.id, action: "login", entity: "user",
    detail: `Connexion ${usedBackup ? "via code de secours" : "avec 2FA"} — ${user.email}`,
    ip: clientIp(request), userAgent: clientUa(request),
  });
  const res = await issueSession(user.id, request);
  res.cookies.set(COOKIE_2FA, "", { httpOnly: true, maxAge: 0, path: "/" });
  return res;
}

export async function POST(request: Request) {
  let body: { email?: string; password?: string; ticket?: string; code?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Requête invalide." }, { status: 400 });
  }

  // ─── Étape 2FA ──────────────────────────────────────────────────────────
  if (body.ticket || body.code) return handleTwoFactor(request, body);

  // ─── Étape 1 : mot de passe ─────────────────────────────────────────────
  const email = (body.email ?? "").trim().toLowerCase();
  const ip = clientIp(request);
  const ua = clientUa(request);
  const limitKey = `login:${ip ?? "local"}:${email}`;
  const precheck = peekRateLimit(limitKey, 8, 10 * 60_000);
  if (!precheck.allowed) {
    return NextResponse.json(
      { error: `Trop de tentatives. Réessayez dans ${Math.ceil(precheck.retryAfterSeconds / 60)} min.` },
      { status: 429, headers: { "Retry-After": String(precheck.retryAfterSeconds) } },
    );
  }
  const user = await prisma.user.findUnique({
    where: { email },
    include: { ...USER_INCLUDE, role: { include: { permissions: true, specialRights: true } } },
  });

  // Supervision plateforme : même écran de connexion, session dédiée.
  if (!user) {
    const superAdmin = await prisma.superAdmin.findUnique({ where: { email } });
    if (superAdmin?.isActive && (await bcrypt.compare(body.password ?? "", superAdmin.passwordHash))) {
      resetRateLimit(limitKey);
      const session = await createSuperAdminSession(superAdmin.id, { ip, userAgent: ua });
      await prisma.superAdmin.update({ where: { id: superAdmin.id }, data: { lastLoginAt: new Date() } });
      const res = NextResponse.json({ ok: true, superadmin: true, admin: { name: superAdmin.name, email: superAdmin.email } });
      res.cookies.set(COOKIE_SUPERADMIN, signSuperAdminSession(superAdmin.id, session.id), {
        httpOnly: true,
        sameSite: "lax",
        secure: process.env.NODE_ENV === "production",
        maxAge: SUPERADMIN_MAX_AGE,
        path: "/",
      });
      return res;
    }

    // Espace client : mêmes écran et identifiants que ceux créés depuis la fiche client.
    const portal = await authenticatePortal(email, body.password ?? "");
    if (portal) {
      resetRateLimit(limitKey);
      const res = NextResponse.json({ ok: true, portal: true, mustChangePassword: portal.mustChange });
      res.cookies.set(COOKIE_PORTAL, signPortalSession(portal.companyId, portal.customerId, portal.version), {
        httpOnly: true,
        sameSite: "lax",
        secure: process.env.NODE_ENV === "production",
        maxAge: PORTAL_MAX_AGE,
        path: "/",
      });
      return res;
    }
  }

  if (!user || !user.isActive || !(await bcrypt.compare(body.password ?? "", user.passwordHash))) {
    checkRateLimit(limitKey, 8, 10 * 60_000);
    const company = user?.companyId ?? (await prisma.company.findFirst({ select: { id: true } }))?.id ?? null;
    if (company) {
      await auditLogin(company, email, false, !user ? "compte inconnu" : !user.isActive ? "compte suspendu" : "mot de passe incorrect", { ip, userAgent: ua });
      // Alerte : échecs répétés (seuil 5 en 10 min, une seule notification).
      if (user && !(await isPrincipalLogin(email))) {
        const fails = await recentFailedLogins(company, email);
        if (fails === 5) {
          await notifySecurity(company, "failed_logins", "Échecs de connexion répétés", `${fails} tentatives échouées en 10 min pour ${email} depuis ${ip ?? "IP inconnue"}.`);
        }
      }
    }
    return NextResponse.json({ error: "Identifiants incorrects. Vérifiez votre login et votre mot de passe." }, { status: 401 });
  }

  const companyAccess = await prisma.company.findUnique({
    where: { id: user.companyId },
    select: { isActive: true },
  });
  if (!companyAccess?.isActive) {
    return NextResponse.json({ error: "L’espace de cette entreprise est désactivé. Contactez le support." }, { status: 403 });
  }

  resetRateLimit(limitKey);
  // Restrictions horaires / IP (PROMPT D §4).
  const restriction = checkLoginRestrictions(user, ip);
  if (restriction) {
    await auditLogin(user.companyId, email, false, `connexion refusée — ${restriction}`, { ip, userAgent: ua });
    if (restriction.includes("horaires") && !(await isPrincipalLogin(email))) {
      await notifySecurity(user.companyId, "offhours_login", "Connexion hors horaires refusée", `${user.email} a tenté de se connecter hors de ses horaires autorisés depuis ${ip ?? "?"}.`);
    }
    return NextResponse.json({ error: restriction }, { status: 403 });
  }

  // Durée de vie du mot de passe (politique d'expiration → changement forcé).
  const policy = await getPasswordPolicy(user.companyId);
  if (passwordExpired(user.passwordChangedAt, policy.maxAgeDays)) {
    await prisma.user.update({ where: { id: user.id }, data: { mustChangePassword: true } });
  }

  // Double authentification : challenge avant toute session (PROMPT D §1).
  if (user.totpEnabled && user.totpSecret) {
    await auditLogin(user.companyId, email, true, "mot de passe OK — 2FA requise", { ip, userAgent: ua });
    const res = NextResponse.json({ ok: true, twoFactorRequired: true });
    res.cookies.set(COOKIE_2FA, signTwoFactorTicket(user.id), {
      httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production",
      maxAge: 60 * 5, path: "/",
    });
    return res;
  }

  await prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
  await auditLogin(user.companyId, email, true, undefined, { ip, userAgent: ua });

  // Alerte : connexion réussie hors horaires configurés (si plage définie mais
  // non bloquante impossible — ici on signale les plages contournées manuellement).
  // Les restrictions dures sont déjà gérées ci-dessus ; on signale les connexions
  // la nuit (22 h – 6 h) comme événement de sécurité.
  const h = new Date().getHours();
  if ((h >= 22 || h < 6) && !(await isPrincipalLogin(email))) {
    await notifySecurity(user.companyId, "offhours_login", "Connexion en dehors des heures de bureau", `${user.email} s'est connecté à ${new Date().toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })} depuis ${ip ?? "IP inconnue"}.`);
  }

  return issueSession(user.id, request);
}

export async function GET(request: Request) {
  const token = request.headers.get("cookie")?.match(new RegExp(`${COOKIE_SESSION}=([^;]+)`))?.[1];
  const { verifySessionPayload } = await import("@/lib/auth");
  const { validateUserSession } = await import("@/lib/security");
  const payload = verifySessionPayload(token);
  if (!payload?.pid) return NextResponse.json({ authenticated: false }, { status: 401 });

  const user = await prisma.user.findUnique({ where: { id: payload.pid }, include: USER_INCLUDE });
  if (!user || !user.isActive || !user.companyId) return NextResponse.json({ authenticated: false }, { status: 401 });
  if (payload.sid) {
    const check = await validateUserSession(payload.sid, user.companyId);
    if (!check.ok) return NextResponse.json({ authenticated: false }, { status: 401 });
  }

  const profile = buildSessionProfile(user as never);
  return NextResponse.json({
    authenticated: true,
    mustChangePassword: user.mustChangePassword,
    profile: { name: profile.name, roleLabel: profile.roleLabel, agencyName: profile.agencyName, scope: profile.scope, permissions: profile.permissions },
  });
}
