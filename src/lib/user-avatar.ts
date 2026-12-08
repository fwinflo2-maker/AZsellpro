// Photos de profil des utilisateurs.
// Stockées dans company_settings (clé `profile.avatar.<userId>`, data-URI JPEG
// 256 px) : pas de migration de schéma, incluses dans les sauvegardes.

import { prisma } from "@/lib/prisma";

const PREFIX = "profile.avatar.";
export const MAX_AVATAR_CHARS = 400_000;

export async function getAvatar(companyId: string, userId: string): Promise<string | null> {
  const row = await prisma.companySetting.findUnique({
    where: { companyId_key: { companyId, key: PREFIX + userId } },
    select: { value: true },
  });
  return typeof row?.value === "string" ? row.value : null;
}

/** Photos d'un ensemble d'utilisateurs (userId → data-URI). */
export async function getAvatars(companyId: string, userIds: string[]): Promise<Map<string, string>> {
  if (userIds.length === 0) return new Map();
  const rows = await prisma.companySetting.findMany({
    where: { companyId, key: { in: [...new Set(userIds)].map((id) => PREFIX + id) } },
    select: { key: true, value: true },
  });
  const out = new Map<string, string>();
  for (const r of rows) if (typeof r.value === "string") out.set(r.key.slice(PREFIX.length), r.value);
  return out;
}

export async function setAvatar(companyId: string, userId: string, dataUri: string | null) {
  const key = PREFIX + userId;
  if (!dataUri) {
    await prisma.companySetting.deleteMany({ where: { companyId, key } });
    return;
  }
  await prisma.companySetting.upsert({
    where: { companyId_key: { companyId, key } },
    create: { companyId, key, value: dataUri, updatedById: userId },
    update: { value: dataUri, updatedById: userId, version: { increment: 1 } },
  });
}

export function initials(name: string): string {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]).join("").toUpperCase() || "U";
}
