import { NextResponse } from "next/server";

const DEFAULT_ORIGINS = [
  "app://azsellpro",
  "tauri://localhost",
  "http://tauri.localhost",
  "https://tauri.localhost",
];

const DEV_ORIGINS = [
  "http://localhost:3000",
  "http://127.0.0.1:3000",
  "http://localhost:1420",
  "http://127.0.0.1:1420",
];

export function parseAllowedOrigins(rawEnv = process.env.CORS_ORIGINS, nodeEnv = process.env.NODE_ENV): string[] {
  const fromEnv = (rawEnv ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const base = fromEnv.length > 0 ? fromEnv : [...DEFAULT_ORIGINS];
  if (nodeEnv !== "production") {
    for (const o of DEV_ORIGINS) {
      if (!base.includes(o)) base.push(o);
    }
  }
  return base;
}

export function resolveCorsOrigin(
  requestOrigin: string | null | undefined,
  allowedOrigins = parseAllowedOrigins(),
): string | null {
  if (!requestOrigin) return null;
  const normalized = requestOrigin.trim();
  if (!normalized || normalized === "*") return null;
  return allowedOrigins.includes(normalized) ? normalized : null;
}

export function corsHeadersForRequest(req: Request): Record<string, string> {
  const origin = req.headers.get("origin");
  const matched = resolveCorsOrigin(origin);
  if (!matched) return { Vary: "Origin" };
  return {
    "Access-Control-Allow-Origin": matched,
    "Access-Control-Allow-Credentials": "true",
    "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Device-Id, X-Agency-Id",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
}

export function handleCorsPreflight(req: Request): NextResponse {
  return new NextResponse(null, { status: 204, headers: corsHeadersForRequest(req) });
}

export function jsonWithCors<T>(req: Request, data: T, init?: ResponseInit): NextResponse {
  const headers = {
    ...corsHeadersForRequest(req),
    ...(init?.headers ? Object.fromEntries(new Headers(init.headers).entries()) : {}),
  };
  return NextResponse.json(data, { ...init, headers });
}
