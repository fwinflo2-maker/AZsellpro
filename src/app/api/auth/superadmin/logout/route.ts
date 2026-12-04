import { NextResponse } from "next/server";
import { COOKIE_SUPERADMIN, revokeSuperAdminSession, verifySuperAdminToken } from "@/lib/superadmin";

export async function POST(request: Request) {
  try {
    const token = request.headers.get("cookie")?.match(new RegExp(`${COOKIE_SUPERADMIN}=([^;]+)`))?.[1];
    const payload = verifySuperAdminToken(token);
    if (payload) await revokeSuperAdminSession(payload.sessionId);
  } catch {
    // la déconnexion ne doit jamais échouer côté client
  }
  const res = NextResponse.json({ ok: true });
  res.cookies.set(COOKIE_SUPERADMIN, "", { httpOnly: true, maxAge: 0, path: "/" });
  return res;
}
