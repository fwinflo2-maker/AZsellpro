import { prisma } from "@/lib/prisma";
import { SETUP_KEY } from "@/lib/company-setup";
import { SUBSCRIPTION_KEY, readSubscription, subscriptionState, type Subscription, type SubscriptionState } from "@/lib/subscription";

const DAY = 86_400_000;
/** Décalage du fuseau du Congo (UTC+1) pour le découpage par jour. */
const local = (d: Date) => new Date(d.getTime() + 3_600_000).toISOString();

export interface CompanyOverview {
  id: string;
  name: string;
  legalForm: string;
  taxId: string;
  email: string;
  phone: string;
  isActive: boolean;
  createdAt: string;
  agencies: number;
  agenciesActive: number;
  users: number;
  adminName: string;
  adminLogin: string;
  /** Dernière connexion d'un utilisateur (AAAA-MM-JJ), vide = jamais. */
  lastLogin: string;
  setupPending: boolean;
  idle: boolean;
  subscription: Subscription | null;
  subscriptionState: SubscriptionState;
}

export async function companyOverviews(now: Date): Promise<CompanyOverview[]> {
  const [companies, users, settings] = await Promise.all([
    prisma.company.findMany({
      orderBy: { createdAt: "desc" },
      include: { agencies: { select: { isActive: true } } },
    }),
    prisma.user.findMany({
      orderBy: { createdAt: "asc" },
      select: { companyId: true, name: true, email: true, lastLoginAt: true },
    }),
    prisma.companySetting.findMany({
      where: { key: { in: [SETUP_KEY, SUBSCRIPTION_KEY] } },
      select: { companyId: true, key: true, value: true },
    }),
  ]);
  const today = local(now).slice(0, 10);
  const idleLimit = local(new Date(now.getTime() - 30 * DAY)).slice(0, 10);

  return companies.map((c) => {
    const team = users.filter((u) => u.companyId === c.id);
    const last = team.reduce<Date | null>((m, u) => (u.lastLoginAt && (!m || u.lastLoginAt > m) ? u.lastLoginAt : m), null);
    const lastLogin = last ? local(last).slice(0, 10) : "";
    const setupPending = settings.some((s) => s.companyId === c.id && s.key === SETUP_KEY);
    const subscription = readSubscription(settings.find((s) => s.companyId === c.id && s.key === SUBSCRIPTION_KEY)?.value);
    return {
      id: c.id,
      name: c.name,
      legalForm: c.legalForm ?? "",
      taxId: c.taxId ?? "",
      email: c.email ?? "",
      phone: c.phone ?? "",
      isActive: c.isActive,
      createdAt: local(c.createdAt).slice(0, 10),
      agencies: c.agencies.length,
      agenciesActive: c.agencies.filter((a) => a.isActive).length,
      users: team.length,
      adminName: team[0]?.name ?? "",
      adminLogin: team[0]?.email ?? "",
      lastLogin,
      setupPending,
      idle: c.isActive && !setupPending && lastLogin < idleLimit,
      subscription,
      subscriptionState: subscriptionState(subscription, today),
    };
  });
}

export interface Bucket { label: string; title: string; value: number }

/** Connexions réussies des 30 derniers jours, échecs sur 7 jours et comptes ouverts sur 12 mois. */
export async function platformActivity(now: Date, companies: CompanyOverview[]) {
  const logs = await prisma.auditLog.findMany({
    where: { action: { in: ["login", "login_failed"] }, createdAt: { gte: new Date(now.getTime() - 30 * DAY) } },
    select: { action: true, createdAt: true },
  });

  const logins: Bucket[] = Array.from({ length: 30 }, (_, i) => {
    const key = local(new Date(now.getTime() - (29 - i) * DAY)).slice(0, 10);
    const title = `${key.slice(8)}/${key.slice(5, 7)}`;
    return { label: title, title, value: logs.filter((l) => l.action === "login" && local(l.createdAt).startsWith(key)).length };
  });

  const [year, month] = local(now).split("-").map(Number);
  const created: Bucket[] = Array.from({ length: 12 }, (_, i) => {
    const d = new Date(Date.UTC(year, month - 12 + i, 1));
    const key = d.toISOString().slice(0, 7);
    const label = d.toLocaleDateString("fr-FR", { month: "short", timeZone: "UTC" }).replace(".", "");
    return { label, title: `${label} ${d.getUTCFullYear()}`, value: companies.filter((c) => c.createdAt.startsWith(key)).length };
  });

  const since7 = new Date(now.getTime() - 7 * DAY);
  const failed7d = logs.filter((l) => l.action === "login_failed" && l.createdAt >= since7).length;

  return { logins, created, failed7d };
}

export interface PlatformInsights {
  /** Actions métier tracées sur 30 jours, par entreprise (hors connexions). */
  usage: Map<string, number>;
  /** Échecs de connexion sur 7 jours, par entreprise. */
  failedByCompany: Map<string, number>;
  /** Dernières entrées en mode God (30 jours). */
  god: { companyId: string; detail: string; at: Date }[];
  /** Connexions réussies des 30 jours précédents (pour la tendance). */
  loginsPrev: number;
  staleDevices: number;
  superSessions: number;
}

export async function platformInsights(now: Date): Promise<PlatformInsights> {
  const since30 = new Date(now.getTime() - 30 * DAY);
  const since7 = new Date(now.getTime() - 7 * DAY);
  const prev60 = new Date(now.getTime() - 60 * DAY);
  const [usage, failed, god, loginsPrev, staleDevices, superSessions] = await Promise.all([
    prisma.auditLog.groupBy({ by: ["companyId"], where: { createdAt: { gte: since30 }, action: { notIn: ["login", "login_failed"] } }, _count: { _all: true } }),
    prisma.auditLog.groupBy({ by: ["companyId"], where: { action: "login_failed", createdAt: { gte: since7 } }, _count: { _all: true } }),
    prisma.auditLog.findMany({
      where: { detail: { startsWith: "Mode God ouvert" }, createdAt: { gte: since30 } },
      orderBy: { createdAt: "desc" }, take: 5, select: { companyId: true, detail: true, createdAt: true },
    }),
    prisma.auditLog.count({ where: { action: "login", createdAt: { gte: prev60, lt: since30 } } }),
    prisma.device.count({ where: { revokedAt: null, lastSeenAt: { lt: since7 } } }),
    prisma.superAdminSession.count({ where: { revokedAt: null, expiresAt: { gt: now } } }),
  ]);
  return {
    usage: new Map(usage.map((u) => [u.companyId, u._count._all])),
    failedByCompany: new Map(failed.map((u) => [u.companyId, u._count._all])),
    god: god.map((g) => ({ companyId: g.companyId, detail: g.detail ?? "", at: g.createdAt })),
    loginsPrev,
    staleDevices,
    superSessions,
  };
}
