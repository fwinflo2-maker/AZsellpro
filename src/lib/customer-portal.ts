// Portail client : chaque client de l'entreprise peut recevoir un accès
// personnel (email + mot de passe) pour consulter ses factures, devis,
// règlements et son solde. Les accès sont stockés dans company_settings :
//   • `portal.customer.<customerId>` → { email, hash, enabled, version, lastLoginAt }
//   • `portal.login.<email>`         → customerId (index de connexion)
// Aucune migration de schéma ; les accès sont inclus dans les sauvegardes.

import crypto from "node:crypto";
import bcrypt from "bcryptjs";
import { cookies } from "next/headers";
import { prisma } from "@/lib/prisma";
import { COOKIE_PORTAL, verifyPortalSession } from "@/lib/auth";

export interface PortalAccess {
  email: string;
  hash: string;
  enabled: boolean;
  version: number;
  lastLoginAt: string | null;
  mustChange?: boolean;
}

const ACCESS_KEY = (customerId: string) => `portal.customer.${customerId}`;
const LOGIN_KEY = (email: string) => `portal.login.${email.trim().toLowerCase()}`;

export async function getPortalAccess(companyId: string, customerId: string): Promise<PortalAccess | null> {
  const row = await prisma.companySetting.findUnique({
    where: { companyId_key: { companyId, key: ACCESS_KEY(customerId) } },
    select: { value: true },
  });
  const v = row?.value as Partial<PortalAccess> | null | undefined;
  return v && typeof v.email === "string" && typeof v.hash === "string"
    ? { email: v.email, hash: v.hash, enabled: v.enabled !== false, version: Number(v.version ?? 1), lastLoginAt: v.lastLoginAt ?? null, mustChange: v.mustChange === true }
    : null;
}

/** Statut des accès portail (sans les empreintes) pour une liste de clients. */
export async function portalStatusMap(companyId: string): Promise<Map<string, { email: string; enabled: boolean; lastLoginAt: string | null }>> {
  const rows = await prisma.companySetting.findMany({
    where: { companyId, key: { startsWith: "portal.customer." } },
    select: { key: true, value: true },
  });
  const out = new Map<string, { email: string; enabled: boolean; lastLoginAt: string | null }>();
  for (const r of rows) {
    const v = r.value as Partial<PortalAccess>;
    if (typeof v?.email === "string") out.set(r.key.slice("portal.customer.".length), { email: v.email, enabled: v.enabled !== false, lastLoginAt: v.lastLoginAt ?? null });
  }
  return out;
}

async function writeAccess(companyId: string, customerId: string, access: PortalAccess, userId?: string | null) {
  await prisma.companySetting.upsert({
    where: { companyId_key: { companyId, key: ACCESS_KEY(customerId) } },
    create: { companyId, key: ACCESS_KEY(customerId), value: access as object, updatedById: userId ?? null },
    update: { value: access as object, updatedById: userId ?? null, version: { increment: 1 } },
  });
}

/** Mot de passe provisoire lisible (pas de caractères ambigus). */
function temporaryPassword(): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
  const bytes = crypto.randomBytes(12);
  let out = "";
  for (const b of bytes) out += alphabet[b % alphabet.length];
  return `${out.slice(0, 4)}-${out.slice(4, 8)}-${out.slice(8, 12)}`;
}

/**
 * Crée ou réinitialise l'accès d'un client. Retourne le mot de passe
 * provisoire (affiché une seule fois à l'utilisateur interne).
 */
export async function grantPortalAccess(companyId: string, customerId: string, rawEmail: string, userId?: string | null) {
  const email = rawEmail.trim().toLowerCase();
  if (!/^\S+@\S+\.\S+$/.test(email)) throw new Error("Adresse email du client invalide.");
  const customer = await prisma.customer.findFirst({ where: { id: customerId, companyId }, select: { id: true } });
  if (!customer) throw new Error("Client introuvable.");

  // Un email = un seul client dans l'entreprise.
  const index = await prisma.companySetting.findUnique({ where: { companyId_key: { companyId, key: LOGIN_KEY(email) } }, select: { value: true } });
  if (index && index.value !== customerId) throw new Error("Cet email est déjà utilisé pour l'accès d'un autre client.");

  const previous = await getPortalAccess(companyId, customerId);
  if (previous && previous.email !== email) {
    await prisma.companySetting.deleteMany({ where: { companyId, key: LOGIN_KEY(previous.email) } });
  }
  const password = temporaryPassword();
  const access: PortalAccess = {
    email,
    hash: await bcrypt.hash(password, 10),
    enabled: true,
    version: (previous?.version ?? 0) + 1,
    lastLoginAt: previous?.lastLoginAt ?? null,
    mustChange: true,
  };
  await writeAccess(companyId, customerId, access, userId);
  await prisma.companySetting.upsert({
    where: { companyId_key: { companyId, key: LOGIN_KEY(email) } },
    create: { companyId, key: LOGIN_KEY(email), value: customerId },
    update: { value: customerId },
  });
  return { email, password };
}

export async function setPortalEnabled(companyId: string, customerId: string, enabled: boolean, userId?: string | null) {
  const access = await getPortalAccess(companyId, customerId);
  if (!access) throw new Error("Ce client n'a pas encore d'accès au portail.");
  await writeAccess(companyId, customerId, { ...access, enabled, version: access.version + 1 }, userId);
}

/** Connexion : email + mot de passe → entreprise et client (null si refus). */
export async function authenticatePortal(rawEmail: string, password: string) {
  const email = rawEmail.trim().toLowerCase();
  const candidates = await prisma.companySetting.findMany({ where: { key: LOGIN_KEY(email) }, select: { companyId: true, value: true } });
  for (const c of candidates) {
    if (typeof c.value !== "string") continue;
    const access = await getPortalAccess(c.companyId, c.value);
    if (!access?.enabled || access.email !== email) continue;
    if (!(await bcrypt.compare(password, access.hash))) continue;
    const [company, customer] = await Promise.all([
      prisma.company.findFirst({ where: { id: c.companyId, isActive: true }, select: { id: true } }),
      prisma.customer.findFirst({ where: { id: c.value, companyId: c.companyId, isActive: true }, select: { id: true } }),
    ]);
    if (!company || !customer) continue;
    await writeAccess(c.companyId, c.value, { ...access, lastLoginAt: new Date().toISOString() });
    return { companyId: c.companyId, customerId: c.value, version: access.version, mustChange: access.mustChange === true };
  }
  return null;
}

/** Le client choisit son propre mot de passe (après le mot de passe provisoire). */
export async function changePortalPassword(companyId: string, customerId: string, current: string, next: string) {
  const access = await getPortalAccess(companyId, customerId);
  if (!access?.enabled) throw new Error("Accès désactivé.");
  if (!(await bcrypt.compare(current, access.hash))) throw new Error("Mot de passe actuel incorrect.");
  if (next.length < 8 || !/[A-Za-z]/.test(next) || !/\d/.test(next)) {
    throw new Error("Le nouveau mot de passe doit contenir au moins 8 caractères, dont une lettre et un chiffre.");
  }
  const version = access.version + 1;
  await writeAccess(companyId, customerId, { ...access, hash: await bcrypt.hash(next, 10), version, mustChange: false });
  return version;
}

/** Session portail courante (cookie signé + accès toujours actif et de même version). */
export async function getPortalContext() {
  const store = await cookies();
  const payload = verifyPortalSession(store.get(COOKIE_PORTAL)?.value);
  if (!payload) return null;
  const access = await getPortalAccess(payload.co, payload.cu);
  if (!access?.enabled || access.version !== payload.v) return null;
  const [company, customer] = await Promise.all([
    prisma.company.findFirst({
      where: { id: payload.co, isActive: true },
      select: { id: true, name: true, logoUrl: true, phone: true, email: true, address: true, currency: true },
    }),
    prisma.customer.findFirst({
      where: { id: payload.cu, companyId: payload.co, isActive: true },
      select: { id: true, code: true, name: true, email: true, phone: true, address: true, creditLimit: true, paymentTermsDays: true },
    }),
  ]);
  if (!company || !customer) return null;
  return { company, customer, access };
}
