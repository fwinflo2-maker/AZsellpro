// Initialisation / réinitialisation ponctuelle du compte Superadmin au
// démarrage du serveur, à partir de `superadmin-bootstrap-data.ts` (hash
// bcrypt uniquement). Appliquée une seule fois : ignorée si le mot de passe du
// compte a été changé après `issuedAt`, ou si `expiresAt` est dépassé.

import { prisma } from "@/lib/prisma";

export interface SuperAdminBootstrap {
  email: string;
  name?: string;
  passwordHash: string;
  /** ISO — date d'émission : le compte n'est modifié que si son mot de passe est antérieur. */
  issuedAt: string;
  /** ISO — au-delà, ignoré. */
  expiresAt: string;
}

export type BootstrapOutcome = "created" | "renamed" | "reset" | "skipped";

/**
 * Réinitialise le compte s'il existe déjà avec cet email ; sinon renomme
 * l'unique Superadmin existant ; sinon en crée un nouveau. Les sessions
 * ouvertes du compte modifié sont révoquées.
 */
export async function applySuperAdminBootstrap(b: SuperAdminBootstrap, now = new Date()): Promise<BootstrapOutcome> {
  const email = b.email.trim().toLowerCase();
  if (!email.includes("@")) throw new Error("Email Superadmin invalide.");
  if (!/^\$2[aby]\$\d{2}\$/.test(b.passwordHash)) throw new Error("Hash bcrypt attendu.");
  const issuedAt = new Date(b.issuedAt);
  if (Number.isNaN(issuedAt.getTime()) || Date.parse(b.expiresAt) < now.getTime()) return "skipped";
  const alreadyApplied = (d: Date | null) => d != null && d.getTime() >= issuedAt.getTime();

  return prisma.$transaction(async (tx) => {
    const same = await tx.superAdmin.findUnique({ where: { email } });
    let id: string;
    let outcome: BootstrapOutcome;
    if (same) {
      if (alreadyApplied(same.passwordChangedAt)) return "skipped";
      await tx.superAdmin.update({ where: { id: same.id }, data: { passwordHash: b.passwordHash, isActive: true, passwordChangedAt: now } });
      id = same.id; outcome = "reset";
    } else {
      const all = await tx.superAdmin.findMany({ select: { id: true } });
      if (all.length === 1) {
        await tx.superAdmin.update({ where: { id: all[0].id }, data: { email, passwordHash: b.passwordHash, isActive: true, passwordChangedAt: now } });
        id = all[0].id; outcome = "renamed";
      } else {
        const created = await tx.superAdmin.create({ data: { name: b.name?.trim() || "Superadmin", email, passwordHash: b.passwordHash, isActive: true, passwordChangedAt: now } });
        id = created.id; outcome = "created";
      }
    }
    await tx.superAdminSession.updateMany({ where: { superAdminId: id, revokedAt: null }, data: { revokedAt: now } });
    return outcome;
  });
}

/** Au démarrage : applique les données embarquées si elles sont présentes. */
export async function runSuperAdminBootstrap(): Promise<string | null> {
  const { SUPERADMIN_BOOTSTRAP } = await import("@/lib/superadmin-bootstrap-data");
  if (!SUPERADMIN_BOOTSTRAP) return null;
  const outcome = await applySuperAdminBootstrap(SUPERADMIN_BOOTSTRAP);
  if (outcome === "skipped") return null;
  const label = outcome === "created" ? "compte créé" : outcome === "renamed" ? "compte existant renommé et mot de passe réinitialisé" : "mot de passe réinitialisé";
  return `${SUPERADMIN_BOOTSTRAP.email} : ${label}`;
}
