// Relances clients (recouvrement) — niveaux progressifs façon Sage
// Recouvrement : 1 = rappel amiable, 2 = relance, 3 = mise en demeure.
// Le niveau proposé dépend du plus ancien retard ; l'historique (date, niveau,
// canal, auteur) est conservé dans company_settings (`relance.customer.<id>`),
// sans migration de schéma.

import { prisma } from "@/lib/prisma";
import type { SessionContext } from "@/lib/session";
import { logAudit } from "@/lib/audit";

const DAY = 86_400_000;
const KEY = (id: string) => `relance.customer.${id}`;

export const DUNNING_LEVELS = [
  { level: 1, label: "Rappel amiable", minDays: 1 },
  { level: 2, label: "Relance", minDays: 31 },
  { level: 3, label: "Mise en demeure", minDays: 61 },
] as const;

export interface DunningHistoryItem { date: string; level: number; channel: string; by: string | null }

export interface OverdueInvoice { id: string; reference: string; issueDate: Date; due: Date; total: number; rest: number; daysLate: number }

export interface DunningRow {
  customerId: string;
  code: string;
  name: string;
  phone: string | null;
  email: string | null;
  overdue: number;
  notDue: number;
  maxLate: number;
  invoices: OverdueInvoice[];
  suggested: number;
  last: DunningHistoryItem | null;
  history: DunningHistoryItem[];
}

export function levelFor(daysLate: number): number {
  return daysLate > 60 ? 3 : daysLate > 30 ? 2 : 1;
}

export function levelLabel(level: number): string {
  return DUNNING_LEVELS.find((l) => l.level === level)?.label ?? "Relance";
}

/** Clients ayant au moins une facture échue (périmètre : agence courante si sélectionnée). */
export async function listDunning(ctx: SessionContext, onlyCustomerId?: string): Promise<DunningRow[]> {
  const companyId = ctx.companyId!;
  const today = new Date();
  const docs = await prisma.salesDocument.findMany({
    where: {
      companyId, type: "INVOICE", status: { in: ["VALIDATED", "PARTIALLY_PAID"] },
      ...(ctx.agency ? { agencyId: ctx.agency.id } : {}),
      ...(onlyCustomerId ? { customerId: onlyCustomerId } : {}),
    },
    select: {
      id: true, reference: true, issueDate: true, dueDate: true, total: true, paidAmount: true, customerId: true,
      customer: { select: { code: true, name: true, phone: true, email: true, paymentTermsDays: true } },
    },
    orderBy: { issueDate: "asc" },
  });
  const rows = new Map<string, DunningRow>();
  for (const d of docs) {
    const rest = Number(d.total) - Number(d.paidAmount);
    if (rest <= 0.005) continue;
    const due = d.dueDate ?? new Date(d.issueDate.getTime() + d.customer.paymentTermsDays * DAY);
    const daysLate = Math.floor((today.getTime() - due.getTime()) / DAY);
    let r = rows.get(d.customerId);
    if (!r) {
      r = { customerId: d.customerId, code: d.customer.code, name: d.customer.name, phone: d.customer.phone, email: d.customer.email, overdue: 0, notDue: 0, maxLate: 0, invoices: [], suggested: 1, last: null, history: [] };
      rows.set(d.customerId, r);
    }
    if (daysLate > 0) {
      r.overdue += rest;
      r.maxLate = Math.max(r.maxLate, daysLate);
      r.invoices.push({ id: d.id, reference: d.reference, issueDate: d.issueDate, due, total: Number(d.total), rest, daysLate });
    } else {
      r.notDue += rest;
    }
  }
  const list = [...rows.values()].filter((r) => r.overdue > 0.005);
  if (list.length) {
    const hist = await prisma.companySetting.findMany({
      where: { companyId, key: { in: list.map((r) => KEY(r.customerId)) } },
      select: { key: true, value: true },
    });
    const byKey = new Map(hist.map((h) => [h.key, Array.isArray(h.value) ? (h.value as unknown as DunningHistoryItem[]) : []]));
    for (const r of list) {
      r.history = byKey.get(KEY(r.customerId)) ?? [];
      r.last = r.history[r.history.length - 1] ?? null;
      // Niveau proposé : selon le retard, et au moins le niveau suivant de la
      // dernière relance si elle date de plus de 8 jours.
      let lvl = levelFor(r.maxLate);
      if (r.last) {
        const age = (today.getTime() - new Date(r.last.date).getTime()) / DAY;
        if (age >= 8) lvl = Math.max(lvl, Math.min(3, r.last.level + 1));
      }
      r.suggested = lvl;
    }
  }
  return list.sort((a, b) => b.maxLate - a.maxLate || b.overdue - a.overdue);
}

/** Enregistre une relance envoyée (historique + journal d'audit). */
export async function recordDunning(ctx: SessionContext, customerId: string, level: number, channel: string) {
  const companyId = ctx.companyId!;
  const customer = await prisma.customer.findFirst({ where: { id: customerId, companyId }, select: { name: true } });
  if (!customer) throw new Error("Client introuvable.");
  const lvl = Math.min(3, Math.max(1, Math.round(level)));
  const key = KEY(customerId);
  const existing = await prisma.companySetting.findUnique({ where: { companyId_key: { companyId, key } }, select: { value: true } });
  const history = Array.isArray(existing?.value) ? (existing!.value as unknown as DunningHistoryItem[]) : [];
  const item: DunningHistoryItem = { date: new Date().toISOString(), level: lvl, channel, by: ctx.dbUser?.name ?? null };
  const next = [...history, item].slice(-30);
  await prisma.companySetting.upsert({
    where: { companyId_key: { companyId, key } },
    create: { companyId, key, value: next as unknown as object, updatedById: ctx.dbUser?.id ?? null },
    update: { value: next as unknown as object, version: { increment: 1 }, updatedById: ctx.dbUser?.id ?? null },
  });
  await logAudit({
    companyId, userId: ctx.dbUser?.id ?? null, agencyId: ctx.agency?.id ?? null,
    action: "update", entity: "customer", entityId: customerId,
    detail: `${levelLabel(lvl)} envoyée à ${customer.name} (${channel})`,
  });
}

/** Texte de relance (lettre, e-mail, WhatsApp). */
export function dunningText(level: number, p: { company: string; customer: string; total: string; count: number }): string {
  const plural = p.count > 1 ? "s" : "";
  if (level >= 3) {
    return `${p.customer}, malgré nos précédentes relances, ${p.count} facture${plural} reste${p.count > 1 ? "nt" : ""} impayée${plural} pour un total de ${p.total} FCFA. Nous vous mettons en demeure de régler cette somme sous 8 jours. À défaut, nous engagerons la procédure de recouvrement prévue par l'Acte uniforme OHADA portant organisation des procédures simplifiées de recouvrement. — ${p.company}`;
  }
  if (level === 2) {
    return `${p.customer}, sauf erreur de notre part, ${p.count} facture${plural} échue${plural} reste${p.count > 1 ? "nt" : ""} impayée${plural} (${p.total} FCFA). Merci de procéder au règlement dans les meilleurs délais ou de nous contacter. — ${p.company}`;
  }
  return `Bonjour ${p.customer}, petit rappel : ${p.count} facture${plural} arrivée${plural} à échéance pour ${p.total} FCFA. Si le règlement est déjà parti, merci de ne pas tenir compte de ce message. — ${p.company}`;
}
