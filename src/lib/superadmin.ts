import crypto from "node:crypto";
import { cookies } from "next/headers";
import type { SuperAdmin } from "@prisma/client";
import { prisma } from "@/lib/prisma";

function resolveSecret(): string {
  const s = process.env.SESSION_SECRET;
  if (s) return s;
  if (process.env.NODE_ENV === "production") {
    throw new Error("SESSION_SECRET est requis en production (voir .env.example).");
  }
  return "azsellpro-dev-secret-change-me";
}
let cachedSecret: string | null = null;
function secret(): string {
  if (!cachedSecret) cachedSecret = resolveSecret();
  return cachedSecret;
}
export const COOKIE_SUPERADMIN = "azp_superadmin";
const MAX_AGE = 60 * 60 * 8; // 8 h
const SESSION_TTL_MS = MAX_AGE * 1000;

function b64url(input: string | Buffer) {
  return Buffer.from(input).toString("base64url");
}

function hmac(payload: string) {
  return crypto.createHmac("sha256", secret()).update(payload).digest("base64url");
}

function safeEqual(a: string, b: string) {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}

interface SuperAdminPayload {
  aid: string;
  sid: string;
  exp: number;
}

function decodePayload(token: string | undefined): SuperAdminPayload | null {
  if (!token) return null;
  const [payload, sig] = token.split(".");
  if (!payload || !sig || !safeEqual(sig, hmac(payload))) return null;
  try {
    return JSON.parse(Buffer.from(payload, "base64url").toString()) as SuperAdminPayload;
  } catch {
    return null;
  }
}

export function signSuperAdminSession(adminId: string, sessionId: string): string {
  const payload = b64url(JSON.stringify({ aid: adminId, sid: sessionId, exp: Date.now() + SESSION_TTL_MS }));
  return `${payload}.${hmac(payload)}`;
}

export function verifySuperAdminToken(token: string | undefined): { adminId: string; sessionId: string } | null {
  const data = decodePayload(token);
  if (!data?.aid || !data.sid || data.exp < Date.now()) return null;
  return { adminId: data.aid, sessionId: data.sid };
}

export async function createSuperAdminSession(
  superAdminId: string,
  meta: { ip?: string | null; userAgent?: string | null },
): Promise<{ id: string }> {
  return prisma.superAdminSession.create({
    data: {
      superAdminId,
      ip: meta.ip ?? null,
      userAgent: meta.userAgent?.slice(0, 250) ?? null,
      expiresAt: new Date(Date.now() + SESSION_TTL_MS),
    },
    select: { id: true },
  });
}

export async function revokeSuperAdminSession(sessionId: string) {
  await prisma.superAdminSession.updateMany({
    where: { id: sessionId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

export async function revokeAllSuperAdminSessions(superAdminId: string) {
  await prisma.superAdminSession.updateMany({
    where: { superAdminId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

/** Contexte superadmin courant — null si non authentifié, révoqué ou expiré. */
export async function getSuperAdminContext(): Promise<{ admin: SuperAdmin; sessionId: string } | null> {
  const store = await cookies();
  const payload = verifySuperAdminToken(store.get(COOKIE_SUPERADMIN)?.value);
  if (!payload) return null;

  const session = await prisma.superAdminSession.findUnique({
    where: { id: payload.sessionId },
    include: { superAdmin: true },
  });
  if (!session || session.superAdminId !== payload.adminId) return null;
  if (!session.superAdmin.isActive) return null;
  if (session.revokedAt || session.expiresAt.getTime() < Date.now()) return null;

  if (Date.now() - session.lastSeenAt.getTime() > 60_000) {
    await prisma.superAdminSession.update({
      where: { id: session.id },
      data: { lastSeenAt: new Date() },
    });
  }

  return { admin: session.superAdmin, sessionId: session.id };
}
