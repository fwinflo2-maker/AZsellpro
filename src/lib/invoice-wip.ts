// Saisies de facture en cours, gardées aussi sur le serveur : on les retrouve
// depuis un autre poste (clé company_settings `invoice.wip.<userId>`).

import { prisma } from "@/lib/prisma";
import type { InvoiceDraft } from "@/lib/invoice-draft-store";

export interface WipState {
  drafts: InvoiceDraft[];
  /** Saisies terminées ou abandonnées : les autres postes les oublient. */
  done: string[];
}

const key = (userId: string) => `invoice.wip.${userId}`;

export async function readWip(companyId: string, userId: string): Promise<WipState> {
  const row = await prisma.companySetting.findUnique({ where: { companyId_key: { companyId, key: key(userId) } }, select: { value: true } });
  const value = (row?.value ?? {}) as unknown as Partial<WipState>;
  return { drafts: value.drafts ?? [], done: value.done ?? [] };
}

export async function writeWip(companyId: string, userId: string, state: WipState) {
  const value = JSON.parse(JSON.stringify({ drafts: state.drafts.slice(0, 20), done: state.done.slice(-200) }));
  await prisma.companySetting.upsert({
    where: { companyId_key: { companyId, key: key(userId) } },
    create: { companyId, key: key(userId), value, updatedById: userId },
    update: { value, updatedById: userId },
  });
}
