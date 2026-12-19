import { NextRequest, NextResponse } from "next/server";

// Nom du cookie de session — dupliqué ici car le middleware (Edge) ne peut pas importer node:crypto.
const SESSION_COOKIE = "azp_session";
const SUPERADMIN_COOKIE = "azp_superadmin";
// Le portail client gère sa propre session (cookie azp_portal, src/lib/customer-portal.ts).
const PUBLIC_PATHS = ["/connexion", "/api/auth", "/api/onboarding", "/portail", "/api/portail"];

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  if (pathname === "/dev/splash") return NextResponse.next();
  if (PUBLIC_PATHS.some((p) => pathname.startsWith(p))) return NextResponse.next();
  if (pathname.startsWith("/_next") || pathname.includes(".")) return NextResponse.next();

  const session = request.cookies.get(SESSION_COOKIE)?.value;
  const superadmin = pathname.startsWith("/superadmin")
    ? request.cookies.get(SUPERADMIN_COOKIE)?.value
    : undefined;
  if (!session && !superadmin) {
    const url = request.nextUrl.clone();
    url.pathname = "/connexion";
    url.searchParams.set("next", pathname);
    return NextResponse.redirect(url);
  }
  // Chemin transmis au layout (contrôle d'accès du profil caissière).
  const headers = new Headers(request.headers);
  headers.set("x-pathname", pathname);
  return NextResponse.next({ request: { headers } });
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\..*).*)"],
};
