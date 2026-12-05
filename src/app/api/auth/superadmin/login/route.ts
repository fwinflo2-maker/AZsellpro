import { NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { prisma } from "@/lib/prisma";
import { COOKIE_SUPERADMIN, createSuperAdminSession, signSuperAdminSession } from "@/lib/superadmin";
import { checkRateLimit, peekRateLimit, resetRateLimit } from "@/lib/rate-limit";

const COOKIE_MAX_AGE = 60 * 60 * 8;

function clientIp(request: Request): string | null {
  const fwd = request.headers.get("x-forwarded-for");
  if (fwd) return fwd.split(",")[0].trim();
  return request.headers.get("x-real-ip");
}

export async function POST(request: Request) {
  let body: { email?: string; password?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Requête invalide." }, { status: 400 });
  }

  const email = (body.email ?? "").trim().toLowerCase();
  const ip = clientIp(request);
  const limitKey = `superadmin:${ip ?? "local"}:${email}`;
  const precheck = peekRateLimit(limitKey, 6, 15 * 60_000);
  if (!precheck.allowed) {
    return NextResponse.json(
      { error: `Trop de tentatives. Réessayez dans ${Math.ceil(precheck.retryAfterSeconds / 60)} min.` },
      { status: 429, headers: { "Retry-After": String(precheck.retryAfterSeconds) } },
    );
  }

  const admin = await prisma.superAdmin.findUnique({ where: { email } });
  if (!admin || !admin.isActive || !(await bcrypt.compare(body.password ?? "", admin.passwordHash))) {
    checkRateLimit(limitKey, 6, 15 * 60_000);
    return NextResponse.json({ error: "Identifiants incorrects." }, { status: 401 });
  }
  resetRateLimit(limitKey);

  const session = await createSuperAdminSession(admin.id, {
    ip,
    userAgent: request.headers.get("user-agent"),
  });
  await prisma.superAdmin.update({ where: { id: admin.id }, data: { lastLoginAt: new Date() } });

  const res = NextResponse.json({ ok: true, admin: { name: admin.name, email: admin.email } });
  res.cookies.set(COOKIE_SUPERADMIN, signSuperAdminSession(admin.id, session.id), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: COOKIE_MAX_AGE,
    path: "/",
  });
  return res;
}
