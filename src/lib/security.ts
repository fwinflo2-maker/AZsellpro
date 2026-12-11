// Sécurité avancée (PROMPT D) : politique de mots de passe, sessions
// révocables, restrictions de connexion, alertes sécurité, chaîne d'audit.

import crypto from "node:crypto";
import bcrypt from "bcryptjs";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { getSetting } from "@/lib/settings";

type Tx = Prisma.TransactionClient;

// ─── Politique de mots de passe (§3) ────────────────────────────────────────

export interface PasswordPolicy {
  minLength: number;
  requireUpper: boolean;
  requireLower: boolean;
  requireDigit: boolean;
  requireSpecial: boolean;
  maxAgeDays: number; // 0 = pas d'expiration
  historyCount: number; // 0 = pas d'historique
}

export async function getPasswordPolicy(companyId: string): Promise<PasswordPolicy> {
  const [min, cx, age, hist] = await Promise.all([
    getSetting(companyId, "security.passwordMinLength"),
    getSetting(companyId, "security.passwordComplexity"),
    getSetting(companyId, "security.passwordMaxAgeDays"),
    getSetting(companyId, "security.passwordHistoryCount"),
  ]);
  const complexity = typeof cx?.value === "string" ? cx.value : "upper,lower,digit";
  const flags = new Set(complexity.split(",").map((s) => s.trim()));
  return {
    minLength: Number(min?.value ?? 8) || 8,
    requireUpper: flags.has("upper"),
    requireLower: flags.has("lower"),
    requireDigit: flags.has("digit"),
    requireSpecial: flags.has("special"),
    maxAgeDays: Math.max(0, Number(age?.value ?? 0) || 0),
    historyCount: Math.max(0, Number(hist?.value ?? 3) || 0),
  };
}

export function validatePassword(password: string, policy: PasswordPolicy): string | null {
  if (password.length < policy.minLength) return `Mot de passe trop court (${policy.minLength} caractères min.).`;
  if (policy.requireUpper && !/[A-Z]/.test(password)) return "Majuscule requise.";
  if (policy.requireLower && !/[a-z]/.test(password)) return "Minuscule requise.";
  if (policy.requireDigit && !/\d/.test(password)) return "Chiffre requis.";
  if (policy.requireSpecial && !/[^A-Za-z0-9]/.test(password)) return "Caractère spécial requis.";
  return null;
}

/** Le mot de passe figure-t-il dans les N derniers (interdiction de réutilisation) ? */
export async function isPasswordReused(userId: string, password: string, historyCount: number): Promise<boolean> {
  if (historyCount <= 0) return false;
  const rows = await prisma.passwordHistory.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
    take: historyCount,
  });
  for (const h of rows) {
    if (await bcrypt.compare(password, h.passwordHash)) return true;
  }
  return false;
}

/** Enregistre le hash dans l'historique (rétention = historyCount). */
export async function recordPasswordHistory(userId: string, passwordHash: string, keep: number, tx?: Tx) {
  const client = tx ?? prisma;
  await client.passwordHistory.create({ data: { userId, passwordHash } });
  if (keep > 0) {
    const stale = await client.passwordHistory.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
      skip: keep,
      select: { id: true },
    });
    if (stale.length) await client.passwordHistory.deleteMany({ where: { id: { in: stale.map((s) => s.id) } } });
  }
}

/** Durée de vie dépassée ? (passwordChangedAt + maxAgeDays) */
export function passwordExpired(passwordChangedAt: Date | null, maxAgeDays: number): boolean {
  if (maxAgeDays <= 0) return false;
  if (!passwordChangedAt) return true; // jamais changé → considéré expiré
  return Date.now() - passwordChangedAt.getTime() > maxAgeDays * 86_400_000;
}

// ─── Sessions (§2) ──────────────────────────────────────────────────────────

export async function getSessionIdleMinutes(companyId: string): Promise<number> {
  const s = await getSetting(companyId, "security.sessionIdleMinutes");
  const v = Number(s?.value ?? 0);
  return v > 0 ? v : 240; // défaut 4 h d'inactivité
}

export async function createUserSession(
  userId: string,
  meta: { ip?: string | null; userAgent?: string | null; ttlHours?: number },
): Promise<{ id: string }> {
  const ttlHours = meta.ttlHours ?? 12;
  return prisma.userSession.create({
    data: {
      userId,
      ip: meta.ip ?? null,
      userAgent: meta.userAgent?.slice(0, 250) ?? null,
      expiresAt: new Date(Date.now() + ttlHours * 3_600_000),
    },
    select: { id: true },
  });
}

/**
 * Valide une session : existe, non révoquée, non expirée, inactive < idle.
 * Met à jour lastSeenAt au plus toutes les 60 s (évite une écriture/requête).
 */
export async function validateUserSession(
  sessionId: string,
  companyId: string,
): Promise<{ ok: boolean; reason?: string }> {
  const s = await prisma.userSession.findUnique({ where: { id: sessionId }, include: { user: { select: { companyId: true, isActive: true } } } });
  if (!s || s.user.companyId !== companyId || !s.user.isActive) return { ok: false, reason: "not_found" };
  if (s.revokedAt) return { ok: false, reason: "revoked" };
  if (s.expiresAt.getTime() < Date.now()) return { ok: false, reason: "expired" };
  const idleMin = await getSessionIdleMinutes(companyId);
  if (Date.now() - s.lastSeenAt.getTime() > idleMin * 60_000) {
    await prisma.userSession.update({ where: { id: s.id }, data: { revokedAt: new Date() } });
    return { ok: false, reason: "idle" };
  }
  if (Date.now() - s.lastSeenAt.getTime() > 60_000) {
    await prisma.userSession.update({ where: { id: s.id }, data: { lastSeenAt: new Date() } });
  }
  return { ok: true };
}

export async function revokeUserSession(sessionId: string, userId: string) {
  await prisma.userSession.updateMany({
    where: { id: sessionId, userId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

export async function revokeAllUserSessions(userId: string) {
  await prisma.userSession.updateMany({
    where: { userId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

export async function listUserSessions(userId: string) {
  return prisma.userSession.findMany({
    where: { userId },
    orderBy: { lastSeenAt: "desc" },
    take: 20,
  });
}

// ─── Restrictions de connexion (§4) ─────────────────────────────────────────

function minutesOfDay(d: Date): number {
  return d.getHours() * 60 + d.getMinutes();
}

function parseHHMM(v: string | null | undefined): number | null {
  if (!v) return null;
  const m = /^(\d{1,2}):(\d{2})$/.exec(v.trim());
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

/** null = autorisé ; sinon motif du refus. */
export function checkLoginRestrictions(
  user: { allowedHoursStart: string | null; allowedHoursEnd: string | null; allowedIps: unknown },
  ip: string | null,
  now: Date = new Date(),
): string | null {
  const start = parseHHMM(user.allowedHoursStart);
  const end = parseHHMM(user.allowedHoursEnd);
  if (start != null && end != null) {
    const cur = minutesOfDay(now);
    const ok = start <= end ? cur >= start && cur <= end : cur >= start || cur <= end; // plage nocturne gérée
    if (!ok) return `Hors des horaires autorisés (${user.allowedHoursStart}–${user.allowedHoursEnd}).`;
  }
  const ips = Array.isArray(user.allowedIps) ? (user.allowedIps as string[]) : [];
  if (ips.length > 0) {
    const cleanIp = (ip ?? "").replace(/^::ffff:/, "");
    const allowed = ips.some((p) => {
      const rule = p.trim();
      if (!rule) return false;
      if (rule.endsWith(".*")) return cleanIp.startsWith(rule.slice(0, -1));
      return rule === cleanIp || rule === ip;
    });
    if (!allowed) return "Adresse IP non autorisée pour ce compte.";
  }
  return null;
}

// ─── Alertes sécurité (§7) ──────────────────────────────────────────────────

/**
 * Notifie les administrateurs et directeurs de l'entreprise.
 * Ne lève jamais d'erreur — la sécurité ne doit pas casser le flux appelant.
 */
export async function notifySecurity(
  companyId: string,
  type: "failed_logins" | "offhours_login" | "rights_change" | "session_revoked_bulk" | "other",
  title: string,
  message: string,
) {
  try {
    const admins = await prisma.user.findMany({
      where: {
        companyId, isActive: true,
        role: { name: { in: ["Administrateur", "Directeur général", "Auditeur", "Administrateur principal"] } },
      },
      select: { id: true },
      take: 20,
    });
    if (!admins.length) return;
    await prisma.notification.createMany({
      data: admins.map((a) => ({
        companyId,
        userId: a.id,
        type: "security",
        title,
        body: message,
        href: "/administration/journal",
      })),
    });
  } catch {
    // silencieux : l'alerte ne doit jamais bloquer
  }
}

/** Compte les échecs de connexion récents sur un email (fenêtre 10 min). */
export async function recentFailedLogins(companyId: string, email: string, windowMinutes = 10): Promise<number> {
  const since = new Date(Date.now() - windowMinutes * 60_000);
  return prisma.auditLog.count({
    where: {
      companyId, action: "login_failed",
      detail: { contains: email },
      createdAt: { gte: since },
    },
  });
}

// ─── Chaînage du journal d'audit (§5) ───────────────────────────────────────

export function auditEntryHash(parts: {
  prevHash: string | null;
  companyId: string; userId: string | null; agencyId: string | null;
  action: string; entity: string; entityId: string | null; detail: string | null;
  createdAt: Date;
}): string {
  const canonical = [
    parts.prevHash ?? "",
    parts.companyId, parts.userId ?? "", parts.agencyId ?? "",
    parts.action, parts.entity, parts.entityId ?? "", parts.detail ?? "",
    parts.createdAt.toISOString(),
  ].join("|");
  return crypto.createHash("sha256").update(canonical).digest("hex");
}

/**
 * Vérifie la chaîne d'audit : retourne l'ID de la première entrée dont
 * l'empreinte ne correspond plus (altération détectée), ou null si intègre.
 */
export async function verifyAuditChain(companyId: string): Promise<{ ok: boolean; brokenId?: string; checked: number }> {
  const rows = await prisma.auditLog.findMany({
    where: { companyId },
    orderBy: { createdAt: "asc" },
    select: {
      id: true, prevHash: true, hash: true, companyId: true, userId: true,
      agencyId: true, action: true, entity: true, entityId: true, detail: true, createdAt: true,
    },
  });
  let prev: string | null = null;
  let chained = 0;
  for (const r of rows) {
    // Les entrées antérieures à la mise en place du chaînage n'ont pas d'empreinte.
    if (!r.hash) { prev = r.hash ?? prev; continue; }
    const expected = auditEntryHash({ ...r, prevHash: prev });
    if (r.hash !== expected || (r.prevHash ?? null) !== prev) {
      return { ok: false, brokenId: r.id, checked: chained };
    }
    prev = r.hash;
    chained++;
  }
  return { ok: true, checked: chained };
}
