// Entreprise ouverte avec le seul nom de l'administrateur : tant que ce
// réglage existe, l'administrateur doit compléter les informations de la
// société avant d'accéder à l'application.

import { prisma } from "@/lib/prisma";

export const SETUP_KEY = "company.setup_pending";

export async function isSetupPending(companyId: string): Promise<boolean> {
  return Boolean(await prisma.companySetting.findFirst({ where: { companyId, key: SETUP_KEY }, select: { key: true } }));
}
