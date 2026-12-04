import { Prisma, PurchaseStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { nextReference } from "@/lib/refs";
import { postJournalEntry } from "@/lib/accounting";
import { notify } from "@/lib/notifications";
import { logAudit } from "@/lib/audit";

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

async function resolvePurchaseAccounts(tx: Prisma.TransactionClient, companyId: string) {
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
    const [supplier, vatRate] = await Promise.all([
      tx.supplier.findFirst({ where: { id: input.supplierId, companyId: ctx.companyId, isActive: true } }),
      defaultVat(tx, ctx.companyId),
    ]);
    if (!supplier) throw new Error("Fournisseur introuvable ou inactif.");

    let ht = 0;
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
        const qty = Math.min(Number(l.received) > 0 ? Number(l.received) : Number(l.quantity), Number(l.quantity));
        ht += qty * Number(l.unitPrice);
      }
      if (ht <= 0) throw new Error("Aucune quantité à facturer sur cette commande.");
    } else {
      throw new Error("Sélectionnez une commande fournisseur à facturer.");
    }

    const tax = (ht * vatRate) / 100;
    const total = ht + tax;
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
        { accountCode: supplierCode, credit: total, agencyId: ctx.agencyId },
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
  },
) {
  if (!(input.amount > 0)) throw new Error("Montant de paiement invalide.");
  const accountCode = { cash: "571", bank: "521", mobile_money: "521", check: "511" }[input.method];

  return prisma.$transaction(async (tx) => {
    const invoice = await tx.supplierInvoice.findFirst({
      where: { id: input.invoiceId, companyId: ctx.companyId },
      include: { supplier: true },
    });
    if (!invoice) throw new Error("Facture introuvable.");
    if (invoice.agencyId !== ctx.agencyId) throw new Error("Facture hors de votre agence.");
    const remaining = Number(invoice.total) - Number(invoice.paidAmount);
    if (input.amount > remaining + 0.005) {
      throw new Error(`Montant supérieur au reste à payer (${remaining} FCFA).`);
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
        { accountCode: "401", debit: input.amount, agencyId: ctx.agencyId },
        { accountCode: accountCode!, credit: input.amount, agencyId: ctx.agencyId },
      ],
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
