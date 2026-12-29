// Portail client : chaque client de l'entreprise peut recevoir un accès
// personnel (email + mot de passe) pour consulter ses factures, devis,
// règlements et son solde. Les accès sont stockés dans company_settings :
//   • `portal.customer.<customerId>` → { email, hash, enabled, version, lastLoginAt }
//   • `portal.login.<email>`         → customerId (index de connexion)
// Aucune migration de schéma ; les accès sont inclus dans les sauvegardes.

import crypto from "node:crypto";
import bcrypt from "bcryptjs";
import { cookies } from "next/headers";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { loginError, normalizeLogin } from "@/lib/login-id";
import { ensureSalesRepTables } from "@/lib/sales-reps";
import { COUNTER_CUSTOMER_CODE } from "@/lib/sales";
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
const LOGIN_KEY = (login: string) => `portal.login.${normalizeLogin(login)}`;

// Un « compte » du portail est un client enregistré (son id) ou un acheteur au
// comptoir (`buyer-<id>`), dont les pièces restent sur le client COMPT-OIR.
const BUYER_PREFIX = "buyer-";
export const buyerAccountId = (buyerId: string) => `${BUYER_PREFIX}${buyerId}`;

export interface AccountHolder {
  id: string;
  kind: "customer" | "counter";
  code: string;
  name: string;
  email: string | null;
  phone: string | null;
  address: string | null;
  creditLimit: number;
  paymentTermsDays: number;
  isActive: boolean;
}

/** Titulaire d'un compte, limité à l'entreprise. Le client « comptoir » global n'en a jamais. */
export async function findAccountHolder(companyId: string, accountId: string): Promise<AccountHolder | null> {
  if (accountId.startsWith(BUYER_PREFIX)) {
    await ensureSalesRepTables();
    const [b] = await prisma.$queryRaw<{ id: string; name: string; phone: string | null }[]>`
      SELECT id, name, phone FROM counter_buyers WHERE id = ${accountId.slice(BUYER_PREFIX.length)} AND company_id = ${companyId}`;
    return b
      ? { id: accountId, kind: "counter", code: "Comptoir", name: b.name, email: null, phone: b.phone, address: null, creditLimit: 0, paymentTermsDays: 0, isActive: true }
      : null;
  }
  const c = await prisma.customer.findFirst({ where: { id: accountId, companyId } });
  if (!c || c.code === COUNTER_CUSTOMER_CODE) return null;
  return {
    id: c.id, kind: "customer", code: c.code, name: c.name, email: c.email, phone: c.phone, address: c.address,
    creditLimit: Number(c.creditLimit), paymentTermsDays: c.paymentTermsDays, isActive: c.isActive,
  };
}

/** Filtres des pièces et règlements d'un compte : un client ne voit jamais que les siens. */
export async function accountScope(companyId: string, accountId: string): Promise<{
  documents: Prisma.SalesDocumentWhereInput;
  payments: Prisma.CustomerPaymentWhereInput;
}> {
  if (!accountId.startsWith(BUYER_PREFIX)) {
    return { documents: { companyId, customerId: accountId }, payments: { companyId, customerId: accountId } };
  }
  await ensureSalesRepTables();
  const rows = await prisma.$queryRaw<{ document_id: string }[]>`
    SELECT document_id FROM counter_buyer_documents WHERE buyer_id = ${accountId.slice(BUYER_PREFIX.length)} AND company_id = ${companyId}`;
  const ids = rows.map((r) => r.document_id);
  // Les avoirs et pièces issues de ces documents suivent le même acheteur.
  if (ids.length) {
    const children = await prisma.salesDocument.findMany({ where: { companyId, parentId: { in: ids } }, select: { id: true } });
    ids.push(...children.map((c) => c.id));
  }
  // Les avances n'ont pas de facture : elles sont liées à l'acheteur.
  const advances = await prisma.$queryRaw<{ payment_id: string }[]>`
    SELECT payment_id FROM advance_buyers WHERE buyer_id = ${accountId.slice(BUYER_PREFIX.length)} AND company_id = ${companyId}`;
  return {
    documents: { companyId, id: { in: ids } },
    payments: { companyId, OR: [{ documentId: { in: ids } }, { id: { in: advances.map((a) => a.payment_id) } }] },
  };
}

/** Le document fait-il partie des pièces émises visibles par ce compte ? */
export async function portalOwnsDocument(companyId: string, accountId: string, documentId: string): Promise<boolean> {
  const scope = await accountScope(companyId, accountId);
  const owned = await prisma.salesDocument.findFirst({
    where: { AND: [scope.documents, { id: documentId }], status: { in: ["VALIDATED", "PARTIALLY_PAID", "PAID"] } },
    select: { id: true },
  });
  return !!owned;
}

export function passwordError(value: string): string | null {
  return value.length < 8 || !/[A-Za-z]/.test(value) || !/\d/.test(value)
    ? "Le mot de passe doit contenir au moins 8 caractères, dont une lettre et un chiffre."
    : null;
}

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
 * Raison pour laquelle un identifiant ne peut pas être donné à ce compte, ou
 * null s'il est libre. L'unicité vaut pour toute la plateforme : la connexion
 * est commune à toutes les entreprises et au personnel.
 */
export async function loginProblem(companyId: string, accountId: string, rawLogin: string): Promise<string | null> {
  const login = normalizeLogin(rawLogin);
  const invalid = loginError(login);
  if (invalid) return invalid;
  // Un identifiant déjà attribué à ce compte reste le sien.
  if ((await getPortalAccess(companyId, accountId))?.email === login) return null;
  const [rows, staff, superAdmin] = await Promise.all([
    prisma.companySetting.findMany({ where: { key: LOGIN_KEY(login) }, select: { companyId: true, value: true } }),
    prisma.user.findUnique({ where: { email: login }, select: { id: true } }),
    prisma.superAdmin.findUnique({ where: { email: login }, select: { id: true } }),
  ]);
  const taken = staff || superAdmin || rows.some((r) => r.companyId !== companyId || r.value !== accountId);
  return taken ? "Cet identifiant est déjà utilisé. Choisissez-en un autre." : null;
}

/** Identifiant libre tiré du nom du client : « marie.kanga », puis « marie.kanga2 »… */
export async function suggestLogin(companyId: string, accountId: string, name: string): Promise<string> {
  const words = name.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  let base = words.slice(0, 2).join(".").slice(0, 40).replace(/\.$/, "");
  if (base.length < 3) base = base ? `client.${base}` : "client";
  for (let i = 1; i <= 30; i++) {
    const candidate = i === 1 ? base : `${base}${i}`;
    if (!(await loginProblem(companyId, accountId, candidate))) return candidate;
  }
  return `${base}${crypto.randomInt(1000, 1_000_000)}`;
}

/**
 * Crée ou met à jour l'accès d'un compte. `password` : mot de passe choisi par
 * l'administrateur ; `keepPassword` : seul l'identifiant change ; sinon un mot
 * de passe provisoire est généré. Retourne le mot de passe à transmettre
 * (null s'il est conservé).
 */
export async function grantPortalAccess(
  companyId: string,
  accountId: string,
  rawLogin: string,
  userId?: string | null,
  options: { password?: string; keepPassword?: boolean; mustChange?: boolean } = {},
) {
  const email = normalizeLogin(rawLogin);
  if (!(await findAccountHolder(companyId, accountId))) throw new Error("Client introuvable.");
  const problem = await loginProblem(companyId, accountId, email);
  if (problem) throw new Error(problem);

  const previous = await getPortalAccess(companyId, accountId);
  const chosen = options.password?.trim() ?? "";
  if (chosen) {
    const weak = passwordError(chosen);
    if (weak) throw new Error(weak);
  }
  const kept = !chosen && options.keepPassword === true ? previous : null;
  const password = kept ? null : chosen || temporaryPassword();
  if (previous && previous.email !== email) {
    await prisma.companySetting.deleteMany({ where: { companyId, key: LOGIN_KEY(previous.email) } });
  }
  const access: PortalAccess = {
    email,
    hash: kept ? kept.hash : await bcrypt.hash(password!, 10),
    enabled: kept ? kept.enabled : true,
    version: (previous?.version ?? 0) + 1,
    lastLoginAt: previous?.lastLoginAt ?? null,
    mustChange: kept ? kept.mustChange === true : chosen ? options.mustChange === true : true,
  };
  await writeAccess(companyId, accountId, access, userId);
  await prisma.companySetting.upsert({
    where: { companyId_key: { companyId, key: LOGIN_KEY(email) } },
    create: { companyId, key: LOGIN_KEY(email), value: accountId },
    update: { value: accountId },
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
  const email = normalizeLogin(rawEmail);
  const candidates = await prisma.companySetting.findMany({ where: { key: LOGIN_KEY(email) }, select: { companyId: true, value: true } });
  for (const c of candidates) {
    if (typeof c.value !== "string") continue;
    const access = await getPortalAccess(c.companyId, c.value);
    if (!access?.enabled || access.email !== email) continue;
    if (!(await bcrypt.compare(password, access.hash))) continue;
    const [company, holder] = await Promise.all([
      prisma.company.findFirst({ where: { id: c.companyId, isActive: true }, select: { id: true } }),
      findAccountHolder(c.companyId, c.value),
    ]);
    if (!company || !holder?.isActive) continue;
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
  const weak = passwordError(next);
  if (weak) throw new Error(weak);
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
    findAccountHolder(payload.co, payload.cu),
  ]);
  if (!company || !customer?.isActive) return null;
  return { company, customer, access };
}
