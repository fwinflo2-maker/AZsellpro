import { NextResponse } from "next/server";
import { COOKIE_PORTAL, COOKIE_PROFILE, COOKIE_SESSION } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

export async function POST(request: Request) {
  // Révoque la session serveur (déconnexion immédiate partout — PROMPT D §2).
  try {
    const token = request.headers.get("cookie")?.match(new RegExp(`${COOKIE_SESSION}=([^;]+)`))?.[1];
    if (token) {
      const { verifySessionPayload } = await import("@/lib/auth");
      const payload = verifySessionPayload(token);
      if (payload?.sid) {
        await prisma.userSession.updateMany({
          where: { id: payload.sid, revokedAt: null },
          data: { revokedAt: new Date() },
        });
      }
    }
  } catch {
    // la déconnexion ne doit jamais échouer côté client
  }
  const res = NextResponse.json({ ok: true });
  res.cookies.set(COOKIE_SESSION, "", { httpOnly: true, maxAge: 0, path: "/" });
  res.cookies.set(COOKIE_PROFILE, "", { maxAge: 0, path: "/" });
  res.cookies.set(COOKIE_PORTAL, "", { httpOnly: true, maxAge: 0, path: "/" });
  return res;
}
