import { assertPurchaseLines, isService } from "@/lib/item-rules";
import { Prisma, PurchaseStatus } from "@prisma/client";
import { accountUsedBySource, auxAccountCode } from "@/lib/tiers-accounts";
import { prisma } from "@/lib/prisma";
import { syncPaymentBank } from "@/lib/bank-payments";
import { lockRow } from "@/lib/row-lock";
import { recordCashPayout, recordCashReceipt } from "@/lib/cash";
import { nextReference } from "@/lib/refs";
import { postJournalEntry } from "@/lib/accounting";
import { notify } from "@/lib/notifications";
import { logAudit } from "@/lib/audit";
import { weightedAverageCost } from "@/lib/sales-metrics";

export interface PurchaseContext {
  companyId: string;
  agencyId: string;
  userId?: string | null;
}

export interface PurchaseLineInput {
  itemId: string;
  quantity: number;
  unitPrice: number; // HT
}

const STATUS_LABEL: Record<PurchaseStatus, string> = {
  DRAFT: "Brouillon",
  ORDERED: "Commandée",
  PARTIALLY_RECEIVED: "Réception partielle",
  RECEIVED: "Réceptionnée",
  INVOICED: "Facturée",
  PAID: "Payée",
  CANCELLED: "Annulée",
};

export { STATUS_LABEL as PURCHASE_STATUS_LABEL };

async function defaultVat(tx: Prisma.TransactionClient, companyId: string) {
  const vat = await tx.taxRate.findFirst({ where: { companyId, code: "TVA", isActive: true } });
  return vat ? Number(vat.rate) : 18;
}

/**
 * Taux de TVA par article (fiche article → Taxe). Un article exonéré ou à taux
 * réduit ne génère donc pas 18 % de TVA récupérable (compte 445) à l'achat.
 */
export async function vatRateResolver(tx: Prisma.TransactionClient, companyId: string) {
  const [fallback, items, rates] = await Promise.all([
    defaultVat(tx, companyId),
    tx.item.findMany({ where: { companyId, taxRateId: { not: null } }, select: { id: true, taxRateId: true } }),
    tx.taxRate.findMany({ where: { companyId, isActive: true, type: "VAT" }, select: { id: true, rate: true } }),
  ]);
  const byTax = new Map(rates.map((r) => [r.id, Number(r.rate)]));
  const byItem = new Map<string, number>();
  for (const i of items) {
    const r = i.taxRateId ? byTax.get(i.taxRateId) : undefined;
    if (r != null) byItem.set(i.id, r);
  }
  return (itemId: string) => byItem.get(itemId) ?? fallback;
}

// ─── Création d'une commande fournisseur ────────────────────────────────────

export async function createPurchaseOrder(
  ctx: PurchaseContext,
  input: {
    supplierId: string;
    expectedAt?: Date;
    lines: PurchaseLineInput[];
  },
) {
  if (!input.lines.length) throw new Error("La commande doit contenir au moins une ligne.");

  return prisma.$transaction(async (tx) => {
    const [supplier, agency] = await Promise.all([
      tx.supplier.findFirst({ where: { id: input.supplierId, companyId: ctx.companyId, isActive: true } }),
      tx.agency.findFirst({ where: { id: ctx.agencyId, companyId: ctx.companyId, isActive: true } }),
    ]);
    if (!supplier) throw new Error("Fournisseur introuvable ou inactif.");
    if (!agency) throw new Error("Agence introuvable ou inactive.");

    let total = 0;
    for (const l of input.lines) {
      if (!(Number(l.quantity) > 0)) throw new Error("Quantité invalide.");
      if (!(Number(l.unitPrice) >= 0)) throw new Error("Prix invalide.");
      total += Number(l.quantity) * Number(l.unitPrice);
    }
    await assertPurchaseLines(tx, ctx.companyId, input.lines);

    const reference = await nextReference(tx, ctx.companyId, "BCF", null);
    const order = await tx.purchaseOrder.create({
      data: {
        companyId: ctx.companyId,
        agencyId: ctx.agencyId,
        supplierId: supplier.id,
        reference,
        status: PurchaseStatus.DRAFT,
        orderDate: new Date(),
        expectedAt: input.expectedAt ?? null,
        total,
        lines: {
          create: input.lines.map((l) => ({
            itemId: l.itemId,
            quantity: l.quantity,
            unitPrice: l.unitPrice,
          })),
        },
      },
      include: { lines: true, supplier: true },
    });

    await logAudit({
        companyId: ctx.companyId,
        userId: ctx.userId ?? null,
        agencyId: ctx.agencyId,
        action: "create",
        entity: "purchase_order",
        entityId: order.id,
        detail: `Commande ${reference} — ${supplier.name} — ${total} FCFA HT`,
      }, tx);
    await notify(
      {
        companyId: ctx.companyId,
        audience: `agency:${ctx.agencyId}`,
        type: "info",
        title: `Commande fournisseur ${reference} créée`,
        body: `${supplier.name} — ${total.toLocaleString("fr-FR")} FCFA HT`,
        href: "/achats",
      },
      tx,
    );
    return order;
  });
}

// ─── Passage en commande (envoi au fournisseur) ─────────────────────────────

export async function orderPurchaseOrder(ctx: PurchaseContext, orderId: string) {
  return prisma.$transaction(async (tx) => {
    const order = await tx.purchaseOrder.findFirst({
      where: { id: orderId, companyId: ctx.companyId },
      include: { supplier: true, lines: true },
    });
    if (!order) throw new Error("Commande introuvable.");
    if (order.agencyId !== ctx.agencyId) throw new Error("Commande hors de votre agence.");
    if (order.status !== PurchaseStatus.DRAFT) throw new Error(`Commande déjà ${STATUS_LABEL[order.status].toLowerCase()}.`);

    const updated = await tx.purchaseOrder.update({
      where: { id: order.id },
      data: { status: PurchaseStatus.ORDERED },
    });
    await logAudit({
        companyId: ctx.companyId,
        userId: ctx.userId ?? null,
        agencyId: ctx.agencyId,
        action: "validate",
        entity: "purchase_order",
        entityId: order.id,
        detail: `Commande ${order.reference} envoyée au fournisseur ${order.supplier.name}`,
      }, tx);
    await notify(
      {
        companyId: ctx.companyId,
        audience: `agency:${ctx.agencyId}`,
        type: "info",
        title: `Commande ${order.reference} envoyée`,
        body: `Fournisseur : ${order.supplier.name} — livraison attendue ${order.expectedAt ? order.expectedAt.toISOString().slice(0, 10) : "non précisée"}`,
        href: "/achats",
      },
      tx,
    );
    return updated;
  });
}

// ─── Réception (totale ou partielle) : stock IN ─────────────────────────────

export async function receivePurchaseOrder(
  ctx: PurchaseContext,
  orderId: string,
  receivedLines?: { lineId: string; quantity: number }[],
) {
  return prisma.$transaction(async (tx) => {
    await lockRow(tx, "purchase_orders", orderId);
    const order = await tx.purchaseOrder.findFirst({
      where: { id: orderId, companyId: ctx.companyId },
      include: { lines: true, supplier: true },
    });
    if (!order) throw new Error("Commande introuvable.");
    if (order.agencyId !== ctx.agencyId) throw new Error("Commande hors de votre agence.");
    if (order.status === PurchaseStatus.DRAFT || order.status === PurchaseStatus.CANCELLED || order.status === PurchaseStatus.PAID) {
      throw new Error(`Réception impossible (statut ${STATUS_LABEL[order.status].toLowerCase()}).`);
    }

    const byLine = new Map((receivedLines ?? []).map((r) => [r.lineId, Number(r.quantity)]));

    for (const line of order.lines) {
      const remaining = Number(line.quantity) - Number(line.received);
      const qty = byLine.has(line.id) ? byLine.get(line.id)! : receivedLines ? 0 : remaining;
      if (!(qty >= 0) || qty > remaining + 0.0005) {
        throw new Error(`Quantité reçue invalide sur une ligne (${qty} > ${remaining} restantes).`);
      }
      if (qty <= 0) continue;

      const item = await tx.item.findFirst({ where: { id: line.itemId, companyId: ctx.companyId } });
      if (!item) throw new Error(`Article introuvable (ligne ${line.id}).`);
      // Ancienne commande portant une prestation : reçue, sans entrée en stock.
      if (isService(item.type)) {
        await tx.purchaseOrderLine.update({ where: { id: line.id }, data: { received: { increment: qty } } });
        continue;
      }

      // CMUP (SYSCOHADA, art. 44 AUDCIF) : le coût moyen unitaire pondéré de
      // l'article est recalculé à chaque entrée, sur le stock total société
      // (toutes agences), avec le coût HT de la ligne de commande.
      const stockAgg = await tx.stockLevel.aggregate({
        where: { itemId: item.id, agency: { companyId: ctx.companyId } },
        _sum: { quantity: true },
      });
      const newCost = weightedAverageCost(
        Number(stockAgg._sum.quantity ?? 0), Number(item.purchasePrice), qty, Number(line.unitPrice),
      );
      if (newCost !== Number(item.purchasePrice)) {
        await tx.item.update({ where: { id: item.id }, data: { purchasePrice: newCost } });
      }

      // Stock IN valorisé au coût d'achat de la ligne
      const level = await tx.stockLevel.findUnique({
        where: { agencyId_itemId: { agencyId: order.agencyId, itemId: item.id } },
      });
      if (level) {
        await tx.stockLevel.update({
          where: { agencyId_itemId: { agencyId: order.agencyId, itemId: item.id } },
          data: { quantity: { increment: qty } },
        });
      } else {
        await tx.stockLevel.create({
          data: { agencyId: order.agencyId, itemId: item.id, quantity: qty },
        });
      }
      await tx.stockMovement.create({
        data: {
          companyId: ctx.companyId,
          agencyId: order.agencyId,
          itemId: item.id,
          direction: "IN",
          quantity: qty,
          unitCost: Number(line.unitPrice),
          reason: "purchase",
          reference: order.reference,
          createdById: ctx.userId ?? null,
        },
      });
      await tx.purchaseOrderLine.update({
        where: { id: line.id },
        data: { received: { increment: qty } },
      });
    }

    // Statut global
    const fresh = await tx.purchaseOrder.findUniqueOrThrow({ where: { id: order.id }, include: { lines: true } });
    const allReceived = fresh.lines.every((l) => Number(l.received) >= Number(l.quantity) - 0.0005);
    const someReceived = fresh.lines.some((l) => Number(l.received) > 0);
    const status = allReceived
      ? PurchaseStatus.RECEIVED
      : someReceived
        ? PurchaseStatus.PARTIALLY_RECEIVED
        : order.status;
    const updated = await tx.purchaseOrder.update({ where: { id: order.id }, data: { status } });

    await logAudit({
        companyId: ctx.companyId,
        userId: ctx.userId ?? null,
        agencyId: order.agencyId,
        action: "validate",
        entity: "purchase_order",
        entityId: order.id,
        detail: `Réception ${order.reference} — ${order.supplier.name} — statut ${STATUS_LABEL[status]}`,
      }, tx);
    await notify(
      {
        companyId: ctx.companyId,
        audience: `agency:${order.agencyId}`,
        type: "info",
        title: `Réception ${order.reference} — ${STATUS_LABEL[status]}`,
        body: `Fournisseur : ${order.supplier.name}`,
        href: "/achats",
      },
      tx,
    );
    return updated;
  });
}

// ─── Facture fournisseur depuis une commande réceptionnée ───────────────────

export async function resolvePurchaseAccounts(tx: Prisma.TransactionClient, companyId: string) {
  const settings = await tx.companySetting.findMany({
    where: { companyId, key: { in: ["account.purchases.expense", "account.purchases.vat", "account.purchases.supplier"] } },
    select: { key: true, value: true },
  });
  const byKey = new Map(settings.map((s) => [s.key, typeof s.value === "string" ? s.value.trim() : ""]));
  const expenseCode = byKey.get("account.purchases.expense") || "601";
  const supplierCode = byKey.get("account.purchases.supplier") || "401";
  const configuredVat = byKey.get("account.purchases.vat");
  if (configuredVat) return { expenseCode, supplierCode, vatCode: configuredVat };

  const vatCandidates = await tx.account.findMany({
    where: { companyId, code: { in: ["445", "4452"] }, isActive: true },
    select: { code: true },
  });
  const codes = new Set(vatCandidates.map((a) => a.code));
  const vatCode = codes.has("445") ? "445" : codes.has("4452") ? "4452" : "445";
  return { expenseCode, supplierCode, vatCode };
}

export async function createSupplierInvoice(
  ctx: PurchaseContext,
  input: { supplierId: string; orderId?: string; invoiceDate?: Date; dueDate?: Date },
) {
  return prisma.$transaction(async (tx) => {
    await lockRow(tx, "purchase_orders", input.orderId);
    const [supplier, rateOf] = await Promise.all([
      tx.supplier.findFirst({ where: { id: input.supplierId, companyId: ctx.companyId, isActive: true } }),
      vatRateResolver(tx, ctx.companyId),
    ]);
    if (!supplier) throw new Error("Fournisseur introuvable ou inactif.");

    let ht = 0;
    let tax = 0;
    let order = null;
    if (input.orderId) {
      order = await tx.purchaseOrder.findFirst({
        where: { id: input.orderId, companyId: ctx.companyId, supplierId: supplier.id },
        include: { lines: true },
      });
      if (!order) throw new Error("Commande introuvable pour ce fournisseur.");
      if (order.agencyId !== ctx.agencyId) throw new Error("Commande hors de votre agence.");
      if (order.status === PurchaseStatus.INVOICED || order.status === PurchaseStatus.PAID) {
        throw new Error("Cette commande a déjà été facturée.");
      }
      if (order.status === PurchaseStatus.DRAFT || order.status === PurchaseStatus.CANCELLED) {
        throw new Error("La commande doit être réceptionnée avant facturation.");
      }
      // Facture sur les quantités reçues (ou commandées si pas de suivi)
      for (const l of order.lines) {
        const received = order.status === PurchaseStatus.PARTIALLY_RECEIVED || order.status === PurchaseStatus.RECEIVED;
        const qty = Math.min(received ? Number(l.received) : Number(l.quantity), Number(l.quantity));
        const lineHt = qty * Number(l.unitPrice);
        ht += lineHt;
        tax += (lineHt * rateOf(l.itemId)) / 100;
      }
      if (ht <= 0) throw new Error("Aucune quantité à facturer sur cette commande.");
    } else {
      throw new Error("Sélectionnez une commande fournisseur à facturer.");
    }

    tax = Math.round(tax * 100) / 100;
    const total = Math.round((ht + tax) * 100) / 100;
    const reference = await nextReference(tx, ctx.companyId, "FF", null);

    const invoice = await tx.supplierInvoice.create({
      data: {
        companyId: ctx.companyId,
        agencyId: ctx.agencyId,
        supplierId: supplier.id,
        reference,
        invoiceDate: input.invoiceDate ?? new Date(),
        dueDate: input.dueDate ?? null,
        total,
      },
    });
    if (order) {
      await tx.purchaseOrder.update({ where: { id: order.id }, data: { status: PurchaseStatus.INVOICED } });
      // Commande d'origine : permet de détailler les articles sur l'aperçu et le PDF.
      await tx.companySetting.create({ data: { companyId: ctx.companyId, key: `purchase.invoice.order.${invoice.id}`, value: order.id } });
    }

    // Écriture AC : 601 Achats (débit HT) / 445 TVA récupérable (débit) / 401 Fournisseurs (crédit TTC)
    const { expenseCode, supplierCode, vatCode } = await resolvePurchaseAccounts(tx, ctx.companyId);
    await postJournalEntry(tx, {
      companyId: ctx.companyId,
      journalCode: "AC",
      entryDate: invoice.invoiceDate,
      reference: invoice.reference,
      label: `Facture fournisseur ${invoice.reference} — ${supplier.name}`,
      sourceType: "supplier_invoice",
      sourceId: invoice.id,
      agencyId: ctx.agencyId,
      createdById: ctx.userId ?? null,
      lines: [
        { accountCode: expenseCode, debit: ht, agencyId: ctx.agencyId },
        ...(tax > 0 ? [{ accountCode: vatCode, debit: tax, agencyId: ctx.agencyId }] : []),
        { accountCode: await auxAccountCode(tx, ctx.companyId, "supplier", supplier.id, supplierCode), credit: total, agencyId: ctx.agencyId },
      ],
    });

    await logAudit({
        companyId: ctx.companyId,
        userId: ctx.userId ?? null,
        agencyId: ctx.agencyId,
        action: "create",
        entity: "supplier_invoice",
        entityId: invoice.id,
        detail: `Facture ${reference} — ${supplier.name} — ${total} FCFA TTC`,
      }, tx);
    await notify(
      {
        companyId: ctx.companyId,
        audience: `agency:${ctx.agencyId}`,
        type: "info",
        title: `Facture fournisseur ${reference}`,
        body: `${supplier.name} — ${total.toLocaleString("fr-FR")} FCFA TTC. Dette enregistrée (401).`,
        href: "/achats",
      },
      tx,
    );
    return invoice;
  });
}

// ─── Paiement fournisseur ───────────────────────────────────────────────────

export async function paySupplierInvoice(
  ctx: PurchaseContext,
  input: {
    invoiceId: string;
    method: "cash" | "bank" | "mobile_money" | "check";
    amount: number;
    reference?: string;
    /** Session de caisse débitée (caisse coffre) : la sortie d'espèces y est enregistrée. */
    cashSessionId?: string;
    /** Compte débité (virement, chèque) ; à défaut celui de l'agence. */
    bankAccountId?: string;
  },
) {
  if (!(input.amount > 0)) throw new Error("Montant de paiement invalide.");
  if (input.cashSessionId && input.method !== "cash") throw new Error("Une sortie de caisse est un règlement en espèces.");
  // Chèque émis : il est tiré sur le compte bancaire (521), et non sur 511
  // « Effets à encaisser » qui est un compte de créance (SYSCOHADA révisé).
  // Mobile Money : 552 « Monnaie électronique — téléphone portable » (SYSCOHADA révisé, classe 55).
  const accountCode = { cash: "571", bank: "521", mobile_money: "552", check: "521" }[input.method];

  return prisma.$transaction(async (tx) => {
    await lockRow(tx, "supplier_invoices", input.invoiceId);
    const invoice = await tx.supplierInvoice.findFirst({
      where: { id: input.invoiceId, companyId: ctx.companyId },
      include: { supplier: true },
    });
    if (!invoice) throw new Error("Facture introuvable.");
    // Plan sans compte 552 (anciens dossiers) : repli sur la banque 521.
    const payCode = accountCode === "552" && !(await tx.account.findFirst({ where: { companyId: ctx.companyId, code: "552", isActive: true }, select: { id: true } }))
      ? "521" : accountCode!;
    if (invoice.agencyId !== ctx.agencyId) throw new Error("Facture hors de votre agence.");
    const remaining = Number(invoice.total) - Number(invoice.paidAmount);
    if (input.amount > remaining + 0.005) {
      throw new Error(`Montant supérieur au reste à payer (${remaining} FCFA).`);
    }

    if (input.cashSessionId) {
      await lockRow(tx, "cash_sessions", input.cashSessionId);
      const session = await tx.cashSession.findFirst({
        where: { id: input.cashSessionId, status: "OPEN", register: { agency: { companyId: ctx.companyId } } },
        include: { movements: { select: { direction: true, amount: true } } },
      });
      if (!session) throw new Error("Caisse introuvable ou clôturée.");
      const balance = session.movements.reduce((s, m) => s + (m.direction === "IN" ? 1 : -1) * Number(m.amount), Number(session.openingAmount));
      if (input.amount > balance + 0.005) throw new Error(`Solde de la caisse insuffisant (${Math.round(balance)} FCFA).`);
      await tx.cashMovement.create({
        data: { sessionId: session.id, direction: "OUT", amount: input.amount, reason: `Règlement fournisseur ${invoice.supplier.name}`.slice(0, 190), reference: invoice.reference, createdById: ctx.userId ?? null },
      });
    } else if (input.method === "cash") {
      await recordCashPayout(tx, ctx, { amount: input.amount, reason: `Règlement fournisseur ${invoice.supplier.name}`, reference: invoice.reference });
    }

    const payment = await tx.supplierPayment.create({
      data: {
        companyId: ctx.companyId,
        agencyId: ctx.agencyId,
        supplierId: invoice.supplierId,
        invoiceId: invoice.id,
        method: input.method,
        amount: input.amount,
        reference: input.reference ?? null,
        paidAt: new Date(),
      },
    });

    const paidAmount = Number(invoice.paidAmount) + input.amount;
    const status = paidAmount >= Number(invoice.total) - 0.005 ? "PAID" : "PARTIAL";
    await tx.supplierInvoice.update({ where: { id: invoice.id }, data: { paidAmount, status } });

    const methodLabel = { cash: "Espèces", bank: "Banque", mobile_money: "Mobile Money", check: "Chèque" }[input.method];
    const { supplierCode: collective } = await resolvePurchaseAccounts(tx, ctx.companyId);
    // Même compte tiers que la facture réglée (factures antérieures : collectif).
    const supplierCode = (await accountUsedBySource(tx, ctx.companyId, "supplier_invoice", invoice.id, collective))
      ?? await auxAccountCode(tx, ctx.companyId, "supplier", invoice.supplierId, collective);
    await postJournalEntry(tx, {
      companyId: ctx.companyId,
      journalCode: input.method === "cash" ? "CA" : "BQ",
      entryDate: payment.paidAt,
      reference: input.reference ?? null,
      label: `Paiement fournisseur ${invoice.supplier.name} — ${methodLabel} (${invoice.reference})`,
      sourceType: "supplier_payment",
      sourceId: payment.id,
      agencyId: ctx.agencyId,
      createdById: ctx.userId ?? null,
      lines: [
        { accountCode: supplierCode, debit: input.amount, agencyId: ctx.agencyId },
        { accountCode: payCode, credit: input.amount, agencyId: ctx.agencyId },
      ],
    });
    await syncPaymentBank(tx, {
      companyId: ctx.companyId, agencyId: ctx.agencyId, sourceType: "supplier_payment", sourceId: payment.id,
      bankAccountId: input.bankAccountId, date: payment.paidAt, reference: input.reference ?? invoice.reference,
      label: `Paiement ${invoice.supplier.name} — ${methodLabel} (${invoice.reference})`,
    });

    await logAudit({
        companyId: ctx.companyId,
        userId: ctx.userId ?? null,
        agencyId: ctx.agencyId,
        action: "create",
        entity: "supplier_payment",
        entityId: payment.id,
        detail: `Paiement ${input.amount} FCFA — ${invoice.supplier.name} (${methodLabel})`,
      }, tx);
    await notify(
      {
        companyId: ctx.companyId,
        audience: `agency:${ctx.agencyId}`,
        type: "info",
        title: `Paiement fournisseur ${input.amount.toLocaleString("fr-FR")} FCFA`,
        body: `${invoice.supplier.name} — ${invoice.reference} (${methodLabel})`,
        href: "/achats",
      },
      tx,
    );
    return payment;
  });
}

/** Espèces nettes versées au fournisseur pour une commande (paiements moins remboursements). */
export async function orderCashPaid(
  db: Prisma.TransactionClient | typeof prisma,
  companyId: string,
  orderId: string,
  orderReference: string,
) {
  const links = await db.companySetting.findMany({ where: { companyId, key: { startsWith: "purchase.invoice.order." } }, select: { key: true, value: true } });
  const invoiceIds = links.filter((l) => l.value === orderId).map((l) => l.key.slice("purchase.invoice.order.".length));
  const [payments, refunds, invoice] = await Promise.all([
    db.supplierPayment.aggregate({ where: { companyId, invoiceId: { in: invoiceIds }, method: { not: "avoir_fournisseur" } }, _sum: { amount: true } }),
    db.supplierPayment.aggregate({ where: { companyId, invoiceId: null, amount: { lt: 0 }, reference: { endsWith: ` ${orderReference}` } }, _sum: { amount: true } }),
    db.supplierInvoice.findFirst({ where: { companyId, id: { in: invoiceIds } }, select: { reference: true } }),
  ]);
  const paid = Math.round((Number(payments._sum.amount ?? 0) + Number(refunds._sum.amount ?? 0)) * 100) / 100;
  return { paid: Math.max(0, paid), invoiceReference: invoice?.reference ?? null };
}

// ─── Argent rendu par le fournisseur sur un retour ─────────────────────────

const RETURN_KEY = "purchase.return.";

interface ReturnRecord { orderId: string; orderReference: string; supplierId: string; agencyId: string; total: number; date: string }

const cents = (n: number) => Math.round(n * 100) / 100;

/** Retours fournisseurs pour lesquels de l'argent reste à recevoir. */
export async function listSupplierRefunds(companyId: string, agencyIds: string[], db: Prisma.TransactionClient | typeof prisma = prisma) {
  const rows = await db.companySetting.findMany({ where: { companyId, key: { startsWith: RETURN_KEY } }, select: { key: true, value: true } });
  const records = rows
    .map((r) => ({ reference: r.key.slice(RETURN_KEY.length), ...(r.value as unknown as ReturnRecord) }))
    .filter((r) => agencyIds.includes(r.agencyId));
  const out = [];
  for (const r of records) {
    const [received, applied] = await Promise.all([
      db.supplierPayment.aggregate({ where: { companyId, amount: { lt: 0 }, reference: { startsWith: `Remboursement ${r.reference} ` } }, _sum: { amount: true } }),
      db.supplierPayment.aggregate({ where: { companyId, method: "avoir_fournisseur", reference: r.reference }, _sum: { amount: true } }),
    ]);
    const refunded = cents(-Number(received._sum.amount ?? 0));
    if (refunded >= r.total - 0.005) continue;
    const { paid } = await orderCashPaid(db, companyId, r.orderId, r.orderReference);
    const amount = cents(Math.min(r.total - refunded, paid));
    if (amount <= 0.005) continue;
    const supplier = await db.supplier.findFirst({ where: { id: r.supplierId, companyId }, select: { name: true } });
    out.push({ ...r, supplier: supplier?.name ?? "Fournisseur", refunded, deducted: cents(Number(applied._sum.amount ?? 0)), amount });
  }
  return out;
}

/** Entrée en caisse de tout ou partie de ce que le fournisseur doit sur un retour (571 / 401). */
async function receiveSupplierRefund(
  tx: Prisma.TransactionClient,
  ctx: { companyId: string; userId?: string | null },
  returnRef: string,
  value: number,
) {
  const row = await tx.companySetting.findFirst({ where: { companyId: ctx.companyId, key: `${RETURN_KEY}${returnRef}` }, select: { value: true } });
  if (!row) throw new Error("Retour introuvable.");
  const agencyId = (row.value as unknown as ReturnRecord).agencyId;
  const due = (await listSupplierRefunds(ctx.companyId, [agencyId], tx)).find((r) => r.reference === returnRef);
  if (!due) throw new Error("Rien à encaisser sur ce retour : rien n'a été payé ou tout est déjà reçu.");
  if (!(value > 0) || value > due.amount + 0.005) throw new Error(`Au plus ${due.amount} FCFA peuvent être encaissés sur ce retour.`);

  // Ce qui dépasse le solde libre du retour avait été déduit d'une facture : on le reprend.
  let excess = cents(value - Math.max(0, due.total - due.refunded - due.deducted));
  if (excess > 0.005) {
    const applications = await tx.supplierPayment.findMany({ where: { companyId: ctx.companyId, method: "avoir_fournisseur", reference: returnRef } });
    for (const a of applications) {
      if (excess <= 0.005) break;
      const take = Math.min(excess, Number(a.amount));
      if (take >= Number(a.amount) - 0.005) await tx.supplierPayment.delete({ where: { id: a.id } });
      else await tx.supplierPayment.update({ where: { id: a.id }, data: { amount: { decrement: take } } });
      if (a.invoiceId) {
        const invoice = await tx.supplierInvoice.findUniqueOrThrow({ where: { id: a.invoiceId }, select: { paidAmount: true, total: true } });
        const paidAmount = cents(Number(invoice.paidAmount) - take);
        await tx.supplierInvoice.update({
          where: { id: a.invoiceId },
          data: { paidAmount, status: paidAmount >= Number(invoice.total) - 0.005 ? "PAID" : paidAmount > 0.005 ? "PARTIAL" : "UNPAID" },
        });
      }
      excess = cents(excess - take);
    }
  }

  const rest = cents(due.amount - value);
  const label = `Remboursement fournisseur ${due.supplier} — retour ${returnRef}${rest > 0 ? ` (reste ${rest} FCFA)` : ""}`.slice(0, 190);
  const { invoiceReference } = await orderCashPaid(tx, ctx.companyId, due.orderId, due.orderReference);
  await recordCashReceipt(tx, { companyId: ctx.companyId, agencyId, userId: ctx.userId }, { amount: value, reference: invoiceReference ?? returnRef, reason: label });
  const payment = await tx.supplierPayment.create({
    data: {
      companyId: ctx.companyId,
      agencyId,
      supplierId: due.supplierId,
      method: "cash",
      amount: -value,
      reference: `Remboursement ${returnRef} ${due.orderReference}`,
      paidAt: new Date(),
    },
  });
  const { supplierCode } = await resolvePurchaseAccounts(tx, ctx.companyId);
  await postJournalEntry(tx, {
    companyId: ctx.companyId,
    journalCode: "CA",
    entryDate: payment.paidAt,
    reference: returnRef,
    label,
    sourceType: "supplier_payment",
    sourceId: payment.id,
    agencyId,
    createdById: ctx.userId ?? null,
    lines: [
      { accountCode: "571", debit: value, agencyId },
      { accountCode: await auxAccountCode(tx, ctx.companyId, "supplier", due.supplierId, supplierCode), credit: value, agencyId },
    ],
  });
}

/** Encaisse plus tard le reste d'un retour fournisseur. */
export async function refundSupplierReturn(
  ctx: { companyId: string; agencyIds: string[]; userId?: string | null },
  input: { returnReference: string; amount: number },
) {
  return prisma.$transaction(async (tx) => {
    const row = await tx.companySetting.findFirst({ where: { companyId: ctx.companyId, key: `${RETURN_KEY}${input.returnReference}` }, select: { value: true } });
    const record = row?.value as unknown as ReturnRecord | undefined;
    if (!record || !ctx.agencyIds.includes(record.agencyId)) throw new Error("Retour hors de votre périmètre.");
    // Verrou : le même reste ne s'encaisse pas deux fois.
    await lockRow(tx, "purchase_orders", record.orderId);
    await receiveSupplierRefund(tx, ctx, input.returnReference, cents(input.amount));
  });
}

// ─── Retour fournisseur : stock OUT + écriture AC inverse si facturée ──────

export async function returnPurchaseOrder(
  ctx: PurchaseContext,
  orderId: string,
  returnedLines: { lineId: string; quantity: number }[],
  reason?: string,
  /** Espèces rendues par le fournisseur : tout ou partie du retour. */
  refundAmount = 0,
) {
  const cleanLines = returnedLines.filter((l) => Number(l.quantity) > 0);
  if (!cleanLines.length) throw new Error("Sélectionnez au moins une quantité à retourner.");

  return prisma.$transaction(async (tx) => {
    await lockRow(tx, "purchase_orders", orderId);
    const order = await tx.purchaseOrder.findFirst({
      where: { id: orderId, companyId: ctx.companyId },
      include: { lines: true, supplier: true },
    });
    if (!order) throw new Error("Commande introuvable.");
    if (order.agencyId !== ctx.agencyId) throw new Error("Commande hors de votre agence.");
    if (
      order.status !== PurchaseStatus.PARTIALLY_RECEIVED &&
      order.status !== PurchaseStatus.RECEIVED &&
      order.status !== PurchaseStatus.INVOICED
    ) {
      throw new Error(`Retour impossible sur une commande au statut ${STATUS_LABEL[order.status].toLowerCase()}.`);
    }

    const lineById = new Map(order.lines.map((l) => [l.id, l]));
    const returnRef = await nextReference(tx, ctx.companyId, "BR", order.agencyId);
    let returnHt = 0;
    let returnTax = 0;
    const rateOf = await vatRateResolver(tx, ctx.companyId);

    for (const r of cleanLines) {
      const line = lineById.get(r.lineId);
      if (!line) throw new Error("Ligne de commande introuvable.");
      const qty = Number(r.quantity);
      const alreadyReceived = Number(line.received);
      if (!(qty > 0) || qty > alreadyReceived + 0.0005) {
        throw new Error(`Quantité retournée invalide (${qty} > ${alreadyReceived} reçues).`);
      }

      const item = await tx.item.findFirst({ where: { id: line.itemId, companyId: ctx.companyId } });
      if (!item) throw new Error(`Article introuvable (ligne ${line.id}).`);

      const level = await tx.stockLevel.findUnique({
        where: { agencyId_itemId: { agencyId: order.agencyId, itemId: item.id } },
      });
      const available = Number(level?.quantity ?? 0);
      if (available < qty - 0.0005) {
        throw new Error(`Stock insuffisant pour retourner ${item.name} (${available} < ${qty}).`);
      }

      const taken = await tx.stockLevel.updateMany({
        where: { agencyId: order.agencyId, itemId: item.id, quantity: { gte: qty - 0.0005 } },
        data: { quantity: { decrement: qty } },
      });
      if (!taken.count) throw new Error(`Stock insuffisant pour retourner ${item.name}.`);
      await tx.stockMovement.create({
        data: {
          companyId: ctx.companyId,
          agencyId: order.agencyId,
          itemId: item.id,
          direction: "OUT",
          quantity: qty,
          unitCost: Number(line.unitPrice),
          reason: "purchase_return",
          reference: `${returnRef}${reason?.trim() ? ` · ${reason.trim().slice(0, 40)}` : ""}`,
          createdById: ctx.userId ?? null,
        },
      });
      await tx.purchaseOrderLine.update({
        where: { id: line.id },
        data: { received: { decrement: qty } },
      });
      returnHt += qty * Number(line.unitPrice);
      returnTax += (qty * Number(line.unitPrice) * rateOf(line.itemId)) / 100;
    }

    returnHt = Math.round(returnHt * 100) / 100;
    const refund = Math.round(Math.max(0, refundAmount) * 100) / 100;
    if (refund > 0 && order.status !== PurchaseStatus.INVOICED) {
      throw new Error("Commande non facturée : rien n'a été payé, il n'y a rien à rembourser.");
    }

    // Mise à jour du statut si non encore facturée
    if (order.status !== PurchaseStatus.INVOICED) {
      const fresh = await tx.purchaseOrder.findUniqueOrThrow({ where: { id: order.id }, include: { lines: true } });
      const allReceived = fresh.lines.every((l) => Number(l.received) >= Number(l.quantity) - 0.0005);
      const someReceived = fresh.lines.some((l) => Number(l.received) > 0.0005);
      const nextStatus = allReceived
        ? PurchaseStatus.RECEIVED
        : someReceived
          ? PurchaseStatus.PARTIALLY_RECEIVED
          : PurchaseStatus.ORDERED;
      await tx.purchaseOrder.update({ where: { id: order.id }, data: { status: nextStatus } });
    } else if (returnHt > 0) {
      // Commande déjà facturée : extourne AC (401 débit / 601 crédit / 445 crédit) + imputation dette fournisseur
      const tax = Math.round(returnTax * 100) / 100;
      const total = Math.round((returnHt + tax) * 100) / 100;
      const { expenseCode, supplierCode, vatCode } = await resolvePurchaseAccounts(tx, ctx.companyId);

      await postJournalEntry(tx, {
        companyId: ctx.companyId,
        journalCode: "AC",
        entryDate: new Date(),
        reference: returnRef,
        label: `Retour fournisseur ${returnRef} (${order.reference}) — ${order.supplier.name}`,
        sourceType: "purchase_return",
        sourceId: order.id,
        agencyId: order.agencyId,
        createdById: ctx.userId ?? null,
        lines: [
          { accountCode: await auxAccountCode(tx, ctx.companyId, "supplier", order.supplierId, supplierCode), debit: total, agencyId: order.agencyId },
          { accountCode: expenseCode, credit: returnHt, agencyId: order.agencyId },
          ...(tax > 0 ? [{ accountCode: vatCode, credit: tax, agencyId: order.agencyId }] : []),
        ],
      });

      // Suivi du retour : ce qui n'est pas rendu maintenant reste à encaisser.
      await tx.companySetting.create({
        data: {
          companyId: ctx.companyId,
          key: `${RETURN_KEY}${returnRef}`,
          value: { orderId: order.id, orderReference: order.reference, supplierId: order.supplierId, agencyId: order.agencyId, total, date: new Date().toISOString().slice(0, 10) },
        },
      });
      if (refund > 0) await receiveSupplierRefund(tx, ctx, returnRef, refund);

      const openInvoice = await tx.supplierInvoice.findFirst({
        where: {
          companyId: ctx.companyId,
          agencyId: order.agencyId,
          supplierId: order.supplierId,
          status: { in: ["UNPAID", "PARTIAL"] },
        },
        orderBy: { createdAt: "desc" },
      });
      if (openInvoice) {
        const remaining = Number(openInvoice.total) - Number(openInvoice.paidAmount);
        const applied = Math.min(total - refund, Math.max(0, remaining));
        if (applied > 0.005) {
          await tx.supplierPayment.create({
            data: {
              companyId: ctx.companyId,
              agencyId: order.agencyId,
              supplierId: order.supplierId,
              invoiceId: openInvoice.id,
              method: "avoir_fournisseur",
              amount: applied,
              reference: returnRef,
              paidAt: new Date(),
            },
          });
          const paidAmount = Number(openInvoice.paidAmount) + applied;
          const invStatus = paidAmount >= Number(openInvoice.total) - 0.005 ? "PAID" : "PARTIAL";
          await tx.supplierInvoice.update({
            where: { id: openInvoice.id },
            data: { paidAmount, status: invStatus },
          });
        }
      }
    }

    await logAudit({
      companyId: ctx.companyId,
      userId: ctx.userId ?? null,
      agencyId: order.agencyId,
      action: "return",
      entity: "purchase_order",
      entityId: order.id,
      detail: `Retour fournisseur ${returnRef} sur ${order.reference} — ${returnHt} FCFA HT${reason?.trim() ? ` (${reason.trim()})` : ""}`,
    }, tx);

    await notify({
      companyId: ctx.companyId,
      audience: `agency:${order.agencyId}`,
      type: "info",
      title: `Retour fournisseur ${returnRef}`,
      body: `${order.supplier.name} — ${returnHt.toLocaleString("fr-FR")} FCFA HT retournés depuis ${order.reference}`,
      href: "/achats",
    }, tx);

    return { reference: returnRef, totalHt: returnHt, refund };
  });
}

// ─── Lectures ───────────────────────────────────────────────────────────────

export async function listPurchaseOrders(companyId: string, opts: { agencyIds?: string[]; take?: number } = {}) {
  return prisma.purchaseOrder.findMany({
    where: {
      companyId,
      ...(opts.agencyIds?.length ? { agencyId: { in: opts.agencyIds } } : {}),
    },
    include: { supplier: true, lines: true },
    orderBy: { createdAt: "desc" },
    take: opts.take ?? 100,
  });
}

export async function listSupplierInvoices(companyId: string, opts: { agencyIds?: string[]; take?: number } = {}) {
  return prisma.supplierInvoice.findMany({
    where: {
      companyId,
      ...(opts.agencyIds?.length ? { agencyId: { in: opts.agencyIds } } : {}),
    },
    include: { supplier: true, payments: true },
    orderBy: { createdAt: "desc" },
    take: opts.take ?? 100,
  });
}

export async function listSuppliers(companyId: string) {
  return prisma.supplier.findMany({ where: { companyId, isActive: true }, orderBy: { name: "asc" } });
}
