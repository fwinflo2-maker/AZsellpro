import crypto from "node:crypto";

// Session signée HMAC — le cookie ne contient que l'ID utilisateur et l'ID de
// session UserSession ; la validité réelle est vérifiée en base à chaque
// requête (PROMPT D §2 : révocation immédiate, expiration par inactivité).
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
export const COOKIE_SESSION = "azp_session";
export const COOKIE_PROFILE = "azp_profile";
/** Ticket temporaire en attente du second facteur (5 min). */
export const COOKIE_2FA = "azp_2fa";
export const MAX_AGE = 60 * 60 * 12; // 12 h (borné par la politique d'inactivité)
const TWO_FA_TTL = 60 * 5;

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

function decodePayload<T>(token: string | undefined): T | null {
  if (!token) return null;
  const [payload, sig] = token.split(".");
  if (!payload || !sig || !safeEqual(sig, hmac(payload))) return null;
  try {
    return JSON.parse(Buffer.from(payload, "base64url").toString()) as T;
  } catch {
    return null;
  }
}

export interface SessionPayload {
  /** userId */
  pid: string;
  /** userSession.id — null pour les sessions héritées sans session serveur. */
  sid?: string | null;
  /** Session « mode God » ouverte par un superadministrateur. */
  god?: boolean;
  /** Mode God avec modification activée ; sinon diagnostic en lecture seule. */
  write?: boolean;
  exp: number;
}

export function signSession(userId: string, sessionId?: string | null, god = false, write = false): string {
  const payload = b64url(
    JSON.stringify({ pid: userId, sid: sessionId ?? null, exp: Date.now() + MAX_AGE * 1000, ...(god ? { god: true, ...(write ? { write: true } : {}) } : {}) }),
  );
  return `${payload}.${hmac(payload)}`;
}

export function verifySession(token: string | undefined): string | null {
  const data = decodePayload<SessionPayload>(token);
  if (!data?.pid || data.exp < Date.now()) return null;
  return data.pid;
}

/** Payload complet (userId + sessionId) pour la validation côté session.ts. */
export function verifySessionPayload(token: string | undefined): SessionPayload | null {
  const data = decodePayload<SessionPayload>(token);
  if (!data?.pid || data.exp < Date.now()) return null;
  return data;
}

/** Ticket de second facteur : prouve le mot de passe, pas encore la session. */
export function signTwoFactorTicket(userId: string): string {
  const payload = b64url(JSON.stringify({ uid: userId, exp: Date.now() + TWO_FA_TTL * 1000 }));
  return `${payload}.${hmac(payload)}`;
}

export function verifyTwoFactorTicket(token: string | undefined): string | null {
  const data = decodePayload<{ uid: string; exp: number }>(token);
  if (!data?.uid || data.exp < Date.now()) return null;
  return data.uid;
}

export function profileCookieValue(profile: { name: string; roleLabel: string; agencyName?: string; scope: string; permissions?: unknown }) {
  return encodeURIComponent(JSON.stringify(profile));
}

// ─── Portail client ──────────────────────────────────────────────────────────
// Session distincte des comptes internes : le cookie ne porte que l'entreprise,
// le client et la version de ses identifiants (révocation immédiate en
// incrémentant la version : changement de mot de passe, désactivation).
export const COOKIE_PORTAL = "azp_portal";
export const PORTAL_MAX_AGE = 60 * 60 * 8; // 8 h

export interface PortalPayload { co: string; cu: string; v: number; exp: number }

export function signPortalSession(companyId: string, customerId: string, version: number): string {
  const payload = b64url(JSON.stringify({ co: companyId, cu: customerId, v: version, exp: Date.now() + PORTAL_MAX_AGE * 1000 }));
  return `${payload}.${hmac(payload)}`;
}

export function verifyPortalSession(token: string | undefined): PortalPayload | null {
  const data = decodePayload<PortalPayload>(token);
  if (!data?.co || !data.cu || data.exp < Date.now()) return null;
  return data;
}
