// Inventaire permanent SYSCOHADA : les mouvements de stock sont comptabilisés
// au journal OD (311 ↔ 6031 ; stock de départ 311 ↔ 471), une écriture par
// agence et par jour. On ne modifie jamais une écriture : seul l'écart entre la
// valeur des mouvements et ce qui est déjà passé est ajouté.

import { isGodReadOnly } from "@/lib/god-readonly";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { postJournalEntry } from "@/lib/accounting";
import { stockDay, stockTargets } from "@/lib/stock-variation";

const SOURCE = "stock_variation";
const VARIATION_ACCOUNT = "6031";
const OPENING_ACCOUNT = "471";

/** Dernier état traité par société : évite de tout relire à chaque écran. */
const seen = new Map<string, string>();
const running = new Map<string, Promise<number>>();

async function signature(companyId: string): Promise<string> {
  const [moves, years] = await Promise.all([
    prisma.stockMovement.aggregate({ where: { companyId }, _count: true, _max: { createdAt: true } }),
    prisma.fiscalYear.findMany({ where: { companyId, status: "OPEN" }, select: { id: true }, orderBy: { id: "asc" } }),
  ]);
  return `${moves._count}|${moves._max.createdAt?.getTime() ?? 0}|${years.map((y) => y.id).join(",")}`;
}

async function ensureAccount(tx: Prisma.TransactionClient, companyId: string, code: string, label: string) {
  const found = await tx.account.findFirst({ where: { companyId, code }, select: { id: true, isActive: true } });
  if (!found) await tx.account.create({ data: { companyId, code, label, class: Number(code[0]) } });
  else if (!found.isActive) await tx.account.update({ where: { id: found.id }, data: { isActive: true } });
}

async function post(companyId: string): Promise<number> {
  return prisma.$transaction(async (tx) => {
    // Verrou : deux écrans ouverts en même temps ne doublent pas les écritures.
    await tx.$queryRaw`SELECT id FROM companies WHERE id = ${companyId} FOR UPDATE`;

    const years = await tx.fiscalYear.findMany({ where: { companyId, status: "OPEN" }, select: { startDate: true, endDate: true } });
    if (!years.length) return 0;
    const iso = (d: Date) => d.toISOString().slice(0, 10);
    const isOpen = (day: string) => years.some((y) => day >= iso(y.startDate) && day <= iso(y.endDate));
    const from = new Date(Math.min(...years.map((y) => y.startDate.getTime())) - 3_600_000);

    const moves = await tx.stockMovement.findMany({
      where: { companyId, createdAt: { gte: from }, item: { type: "PRODUCT" } },
      select: { id: true, agencyId: true, createdAt: true, direction: true, quantity: true, unitCost: true, reason: true, reference: true, itemId: true, item: { select: { purchasePrice: true } } },
    });
    // Sans coût enregistré (inventaire, ajustement) : le prix d'achat du moment
    // est figé sur le mouvement, un changement de prix ne revalorise pas le passé.
    const unpriced = moves.filter((m) => m.unitCost === null && m.reason !== "transfer");
    for (const itemId of new Set(unpriced.map((m) => m.itemId))) {
      const list = unpriced.filter((m) => m.itemId === itemId);
      await tx.stockMovement.updateMany({ where: { id: { in: list.map((m) => m.id) } }, data: { unitCost: list[0].item.purchasePrice } });
    }

    // Ventes et avoirs : le coût des marchandises vendues est constaté à la date
    // de la facture (même jour que la vente au 701), pas au jour de la saisie.
    // Sinon une facture saisie le 12/12 et datée du 30/11 mettait son coût en
    // décembre et son chiffre d'affaires en novembre (« Dépenses du jour » et
    // « Résultat du mois » faussés). Les écritures déjà passées se corrigent
    // d'elles-mêmes : seul l'écart par jour est comptabilisé.
    const docRefs = [...new Set(moves.filter((m) => (m.reason === "sale" || m.reason === "credit_note") && m.reference).map((m) => m.reference!))];
    const issueDates = new Map(
      docRefs.length
        ? (await tx.salesDocument.findMany({ where: { companyId, reference: { in: docRefs } }, select: { reference: true, issueDate: true } }))
            .map((d) => [d.reference, new Date(`${iso(d.issueDate)}T12:00:00.000Z`)] as const)
        : [],
    );
    const dated = moves.map((m) => ({
      ...m,
      createdAt: (m.reason === "sale" || m.reason === "credit_note") && m.reference ? issueDates.get(m.reference) ?? m.createdAt : m.createdAt,
    }));

    const targets = stockTargets(
      dated
        .filter((m) => isOpen(stockDay(m.createdAt)))
        .map((m) => ({ ...m, quantity: Number(m.quantity), unitCost: Number(m.unitCost ?? m.item.purchasePrice ?? 0) })),
    );

    const done = await tx.journalEntry.findMany({
      where: { companyId, sourceType: SOURCE },
      select: { sourceId: true, entryDate: true, lines: { select: { debit: true, credit: true, account: { select: { class: true } } } } },
    });
    const posted = new Map<string, number>();
    for (const e of done) {
      if (!e.sourceId || !isOpen(iso(e.entryDate))) continue;
      const value = e.lines.filter((l) => l.account.class === 3).reduce((s, l) => s + Number(l.debit) - Number(l.credit), 0);
      posted.set(e.sourceId, (posted.get(e.sourceId) ?? 0) + value);
    }

    const keys = [...new Set([...targets.keys(), ...posted.keys()])].sort((a, b) => a.split("|")[1].localeCompare(b.split("|")[1]));
    const pending = keys
      .map((key) => ({ key, delta: Math.round(((targets.get(key) ?? 0) - (posted.get(key) ?? 0)) * 100) / 100 }))
      .filter((p) => Math.abs(p.delta) >= 0.01);
    if (!pending.length) return 0;

    const setting = await tx.companySetting.findUnique({ where: { companyId_key: { companyId, key: "account.stock.inventory" } } });
    const stockAccount = typeof setting?.value === "string" && /^3\d+$/.test(setting.value) ? setting.value : "311";
    await ensureAccount(tx, companyId, stockAccount, "Marchandises");
    await ensureAccount(tx, companyId, VARIATION_ACCOUNT, "Variations des stocks de marchandises");
    await ensureAccount(tx, companyId, OPENING_ACCOUNT, "Comptes d'attente");
    if (!(await tx.journal.findFirst({ where: { companyId, code: "OD", isActive: true }, select: { id: true } }))) return 0;

    for (const { key, delta } of pending) {
      const [agencyId, day, kind] = key.split("|");
      const other = kind === "ouverture" ? OPENING_ACCOUNT : VARIATION_ACCOUNT;
      const amount = Math.abs(delta);
      await postJournalEntry(tx, {
        companyId,
        journalCode: "OD",
        entryDate: new Date(`${day}T00:00:00.000Z`),
        reference: `STK-${day.replace(/-/g, "")}`,
        label: kind === "ouverture" ? `Stock de départ du ${day.split("-").reverse().join("/")}` : `Variation de stock du ${day.split("-").reverse().join("/")}`,
        sourceType: SOURCE,
        sourceId: key,
        agencyId,
        lines: delta > 0
          ? [{ accountCode: stockAccount, debit: amount }, { accountCode: other, credit: amount }]
          : [{ accountCode: other, debit: amount }, { accountCode: stockAccount, credit: amount }],
      });
    }
    return pending.length;
  }, { maxWait: 15_000, timeout: 120_000 });
}

/**
 * Met la comptabilité à jour des mouvements de stock. Appelé avant d'afficher
 * un état comptable ; ne fait jamais échouer l'écran. Retourne le nombre
 * d'écritures passées.
 */
export async function syncStockVariation(companyId: string): Promise<number> {
  if (await isGodReadOnly()) return 0;
  const current = running.get(companyId);
  if (current) return current;
  const job = (async () => {
    try {
      const before = await signature(companyId);
      if (seen.get(companyId) === before) return 0;
      const count = await post(companyId);
      seen.set(companyId, before);
      return count;
    } catch (e) {
      console.error("[STOCK] Variation de stock non comptabilisée :", e instanceof Error ? e.message : e);
      return 0;
    } finally {
      running.delete(companyId);
    }
  })();
  running.set(companyId, job);
  return job;
}

/** Démarrage serveur : rattrape les mouvements de toutes les sociétés. */
export async function syncAllStockVariations(): Promise<number> {
  let total = 0;
  for (const c of await prisma.company.findMany({ select: { id: true } })) total += await syncStockVariation(c.id);
  return total;
}
