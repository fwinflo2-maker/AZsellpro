import crypto from "node:crypto";

export interface JwtAccessClaims {
  sub: string; // userId
  cid: string; // companyId
  did: string; // deviceId
  aid: string | null; // default agencyId
  typ: "access";
  iat: number; // unix seconds
  exp: number; // unix seconds
  jti: string;
}

export interface JwtRefreshClaims {
  sub: string; // userId
  cid: string; // companyId
  did: string; // deviceId
  typ: "refresh";
  iat: number;
  exp: number;
  jti: string;
}

export const ACCESS_TTL_SECONDS = 15 * 60; // 15 min
export const REFRESH_TTL_SECONDS = 30 * 24 * 60 * 60; // 30 jours

function resolveJwtSecret(kind: "access" | "refresh"): string {
  const envKey = kind === "access" ? process.env.JWT_SECRET : process.env.JWT_REFRESH_SECRET;
  const fallback = envKey ?? process.env.JWT_SECRET ?? process.env.SESSION_SECRET;
  if (fallback && fallback.length >= 16) return fallback;
  if (process.env.NODE_ENV === "production") {
    throw new Error(`${kind === "access" ? "JWT_SECRET" : "JWT_REFRESH_SECRET"} est requis en production.`);
  }
  return kind === "access" ? "azsellpro-dev-jwt-access-secret" : "azsellpro-dev-jwt-refresh-secret";
}

function b64url(data: string | Buffer): string {
  return Buffer.from(data).toString("base64url");
}

function signHmac(signingInput: string, secret: string): string {
  return crypto.createHmac("sha256", secret).update(signingInput).digest("base64url");
}

function safeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}

const HEADER_B64 = b64url(JSON.stringify({ alg: "HS256", typ: "JWT" }));

export function signAccessToken(
  params: { userId: string; companyId: string; deviceId: string; agencyId?: string | null },
  nowSec = Math.floor(Date.now() / 1000),
): string {
  const claims: JwtAccessClaims = {
    sub: params.userId,
    cid: params.companyId,
    did: params.deviceId,
    aid: params.agencyId ?? null,
    typ: "access",
    iat: nowSec,
    exp: nowSec + ACCESS_TTL_SECONDS,
    jti: crypto.randomUUID(),
  };
  const body = b64url(JSON.stringify(claims));
  const input = `${HEADER_B64}.${body}`;
  return `${input}.${signHmac(input, resolveJwtSecret("access"))}`;
}

export function signRefreshToken(
  params: { userId: string; companyId: string; deviceId: string },
  nowSec = Math.floor(Date.now() / 1000),
): string {
  const claims: JwtRefreshClaims = {
    sub: params.userId,
    cid: params.companyId,
    did: params.deviceId,
    typ: "refresh",
    iat: nowSec,
    exp: nowSec + REFRESH_TTL_SECONDS,
    jti: crypto.randomUUID(),
  };
  const body = b64url(JSON.stringify(claims));
  const input = `${HEADER_B64}.${body}`;
  return `${input}.${signHmac(input, resolveJwtSecret("refresh"))}`;
}

function verifyJwt<T extends { typ: string; exp: number }>(
  token: string | undefined | null,
  expectedType: "access" | "refresh",
  nowSec = Math.floor(Date.now() / 1000),
): T | null {
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [headerB64, payloadB64, sig] = parts;
  if (!headerB64 || !payloadB64 || !sig) return null;

  const expectedSig = signHmac(`${headerB64}.${payloadB64}`, resolveJwtSecret(expectedType));
  if (!safeEqual(sig, expectedSig)) return null;

  try {
    const header = JSON.parse(Buffer.from(headerB64, "base64url").toString("utf8")) as { alg?: string; typ?: string };
    if (header.alg !== "HS256") return null;
    const claims = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8")) as T;
    if (!claims || claims.typ !== expectedType) return null;
    if (typeof claims.exp !== "number" || claims.exp <= nowSec) return null;
    return claims;
  } catch {
    return null;
  }
}

export function verifyAccessToken(token: string | undefined | null, nowSec?: number): JwtAccessClaims | null {
  const c = verifyJwt<JwtAccessClaims>(token, "access", nowSec);
  return c?.sub && c?.cid && c?.did ? c : null;
}

export function verifyRefreshToken(token: string | undefined | null, nowSec?: number): JwtRefreshClaims | null {
  const c = verifyJwt<JwtRefreshClaims>(token, "refresh", nowSec);
  return c?.sub && c?.cid && c?.did ? c : null;
}

export function hashToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}
