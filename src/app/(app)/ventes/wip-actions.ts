"use server";

// Saisies de facture en cours (tous postes) et catalogue pour la saisie hors connexion.

import { getSessionContext, scopeAgencyIds } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { readWip, writeWip, type WipState } from "@/lib/invoice-wip";
import { listCustomers, listItems, ensureCounterCustomer, isCounterCustomer } from "@/lib/sales";
import type { InvoiceDraft } from "@/lib/invoice-draft-store";
import type { OfflineCatalog } from "@/lib/offline-catalog";

async function seller() {
  const ctx = await getSessionContext();
  if (!ctx?.companyId || !ctx.dbUser || !ctx.can("sales", "create")) return null;
  return { ctx, companyId: ctx.companyId, userId: ctx.dbUser.id };
}

export async function getWipAction(): Promise<WipState | null> {
  const s = await seller();
  return s ? readWip(s.companyId, s.userId) : null;
}

export async function saveWipAction(draft: InvoiceDraft): Promise<{ done: boolean }> {
  const s = await seller();
  if (!s || typeof draft?.id !== "string" || JSON.stringify(draft).length > 60_000) return { done: false };
  const state = await readWip(s.companyId, s.userId);
  if (state.done.includes(draft.id)) return { done: true };
  state.drafts = [draft, ...state.drafts.filter((d) => d.id !== draft.id)];
  await writeWip(s.companyId, s.userId, state);
  return { done: false };
}

/** `done` : la saisie est terminée ou abandonnée pour de bon. */
export async function removeWipAction(id: string, done: boolean): Promise<void> {
  const s = await seller();
  if (!s) return;
  const state = await readWip(s.companyId, s.userId);
  state.drafts = state.drafts.filter((d) => d.id !== id);
  if (done && !state.done.includes(id)) state.done.push(id);
  await writeWip(s.companyId, s.userId, state);
}

/** Clients, articles (prix de vente seuls) et vendeuses, pour saisir sans connexion. */
export async function getOfflineCatalogAction(): Promise<OfflineCatalog | null> {
  const s = await seller();
  if (!s) return null;
  const { ctx, companyId, userId } = s;
  await ensureCounterCustomer(companyId);
  const { listSalesReps } = await import("@/lib/sales-reps");
  const [company, customers, items, agencies, reps] = await Promise.all([
    prisma.company.findUnique({ where: { id: companyId }, select: { name: true } }),
    listCustomers(companyId),
    listItems(companyId),
    prisma.agency.findMany({ where: { id: { in: ctx.agencyIds } }, select: { id: true, name: true }, orderBy: { code: "asc" } }),
    listSalesReps(companyId, { activeOnly: true, agencyIds: scopeAgencyIds(ctx) }),
  ]);
  return {
    userId,
    company: company?.name ?? "",
    at: Date.now(),
    defaultAgencyId: ctx.agency?.id ?? agencies[0]?.id ?? "",
    canChooseAgency: ctx.profile.scope === "all",
    agencies,
    customers: customers.map((c) => ({ id: c.id, name: c.name, code: c.code, isCounter: isCounterCustomer(c), terms: c.paymentTermsDays })),
    items: items.map((i) => ({ id: i.id, sku: i.sku, name: i.name, price: Number(i.salePrice) })),
    reps: reps.map((r) => ({ id: r.id, name: r.name, agencyId: r.agencyId })),
  };
}
