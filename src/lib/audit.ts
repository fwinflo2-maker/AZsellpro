import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { auditEntryHash } from "@/lib/security";

type Tx = Prisma.TransactionClient;

/**
 * Trace une action dans le journal d'audit.
 * Chaque entrée est chaînée : hash = SHA-256(prevHash + champs), ce qui rend
 * toute modification ou suppression a posteriori détectable (PROMPT D §5).
 * Le journal est en ajout seul : aucun chemin de l'application ne met à jour
 * ni ne supprime une entrée d'audit.
 *
 * Le chaînage est sérialisé par company via un verrou de ligne (`companies`
 * FOR UPDATE) pour éviter deux écritures concurrentes sur le même prevHash.
 */
export async function logAudit(
  entry: {
    companyId: string;
    userId?: string | null;
    agencyId?: string | null;
    action: string; // create | update | delete | validate | login ...
    entity: string;
    entityId?: string | null;
    detail?: string | null;
    ip?: string | null;
    userAgent?: string | null;
  },
  tx?: Tx,
) {
  const write = async (client: Tx) => {
    // Verrouille la ligne société : un seul logAudit à la fois par entreprise.
    await client.$queryRaw`SELECT id FROM companies WHERE id = ${entry.companyId} FOR UPDATE`;
    const last = await client.auditLog.findFirst({
      where: { companyId: entry.companyId, hash: { not: null } },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: { hash: true },
    });
    const prevHash = last?.hash ?? null;
    // createdAt est fixé ici (et non par @default(now())) pour que l'empreinte
    // soit calculée sur la valeur réellement stockée.
    const createdAt = new Date();
    const hash = auditEntryHash({
      prevHash,
      companyId: entry.companyId,
      userId: entry.userId ?? null,
      agencyId: entry.agencyId ?? null,
      action: entry.action,
      entity: entry.entity,
      entityId: entry.entityId ?? null,
      detail: entry.detail ?? null,
      createdAt,
    });
    await client.auditLog.create({
      data: {
        companyId: entry.companyId,
        userId: entry.userId ?? null,
        agencyId: entry.agencyId ?? null,
        action: entry.action,
        entity: entry.entity,
        entityId: entry.entityId ?? null,
        detail: entry.detail ?? null,
        prevHash,
        hash,
        ip: entry.ip ?? null,
        userAgent: entry.userAgent?.slice(0, 250) ?? null,
        createdAt,
      },
    });
  };

  if (tx) return write(tx);
  return prisma.$transaction(write);
}
