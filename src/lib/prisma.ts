import { PrismaClient } from "@prisma/client";
import { isBlockedWrite, isGodReadOnly, readOnlyError } from "@/lib/god-readonly";

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

/**
 * URL de connexion avec un pool borné. Sans `connection_limit`, Prisma ouvre
 * (2 × CPU + 1) connexions : sur l'hébergement mutualisé (nombreux cœurs,
 * `max_user_connections` limité) les écrans qui lancent beaucoup de requêtes
 * en parallèle (tableau de bord) se voient refuser des connexions
 * (« Can't reach database server »). Les paramètres déjà présents dans
 * DATABASE_URL sont conservés.
 */
function datasourceUrl(): string | undefined {
  const raw = process.env.DATABASE_URL;
  if (!raw) return undefined;
  try {
    const url = new URL(raw);
    if (!url.searchParams.has("connection_limit")) url.searchParams.set("connection_limit", process.env.DB_CONNECTION_LIMIT || "8");
    if (!url.searchParams.has("pool_timeout")) url.searchParams.set("pool_timeout", "30");
    if (!url.searchParams.has("connect_timeout")) url.searchParams.set("connect_timeout", "15");
    return url.toString();
  } catch {
    return raw;
  }
}

function createClient(): PrismaClient {
  return new PrismaClient({ datasourceUrl: datasourceUrl() }).$extends({
    query: {
      async $allOperations({ model, operation, args, query }) {
        if (isBlockedWrite(model, operation, args) && (await isGodReadOnly())) throw readOnlyError();
        return query(args);
      },
    },
  }) as unknown as PrismaClient;
}

export const prisma = globalForPrisma.prisma ?? createClient();

if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = prisma;
