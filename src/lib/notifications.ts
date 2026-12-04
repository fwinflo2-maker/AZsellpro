import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";

type Tx = Prisma.TransactionClient;

export interface NotifyInput {
  companyId: string;
  /** Destinataire précis. */
  userId?: string | null;
  /** Audience large : "role:<roleId>" ou "agency:<agencyId>" (résolue à la lecture). */
  audience?: string | null;
  type?: "validation" | "alert" | "info" | "security";
  title: string;
  body?: string;
  href?: string;
}

/** Émet une notification (utilisateur ciblé ou audience rôle/agence). */
export async function notify(input: NotifyInput, tx?: Tx) {
  const client = tx ?? prisma;
  await client.notification.create({
    data: {
      companyId: input.companyId,
      userId: input.userId ?? null,
      audience: input.audience ?? null,
      type: input.type ?? "info",
      title: input.title,
      body: input.body ?? null,
      href: input.href ?? null,
    },
  });
}

/** Notifications visibles par un utilisateur : les siennes + les audiences qui le concernent. */
export async function listNotifications(companyId: string, userId: string, roleId: string, agencyIds: string[]) {
  const audiences = [`role:${roleId}`, ...agencyIds.map((id) => `agency:${id}`)];
  return prisma.notification.findMany({
    where: {
      companyId,
      OR: [
        { userId },
        { audience: { in: audiences } },
        { audience: null, userId: null }, // diffusions globales
      ],
    },
    orderBy: { createdAt: "desc" },
    take: 100,
  });
}

export async function unreadCount(companyId: string, userId: string, roleId: string, agencyIds: string[]) {
  const audiences = [`role:${roleId}`, ...agencyIds.map((id) => `agency:${id}`)];
  return prisma.notification.count({
    where: {
      companyId,
      readAt: null,
      OR: [{ userId }, { audience: { in: audiences } }, { audience: null, userId: null }],
    },
  });
}

/** Marque comme lues les notifications de l'utilisateur (ciblées + audiences). */
export async function markAllRead(companyId: string, userId: string, roleId: string, agencyIds: string[]) {
  const audiences = [`role:${roleId}`, ...agencyIds.map((id) => `agency:${id}`)];
  await prisma.notification.updateMany({
    where: {
      companyId,
      readAt: null,
      OR: [{ userId }, { audience: { in: audiences } }, { audience: null, userId: null }],
    },
    data: { readAt: new Date() },
  });
}
