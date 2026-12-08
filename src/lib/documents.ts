// Documents imprimables et PDF (factures, devis, BL, BC, avoirs, achats).
// Charge les données complètes (société, agence, tiers, lignes, règlements,
// coordonnées bancaires, modèle de document) pour <PrintDocument> et le moteur PDF.

import { prisma } from "@/lib/prisma";
import type { DocType } from "@prisma/client";
import {
  DOC_LABEL,
  PAYMENT_LABELS,
  STATUS_LABELS,
  type PrintDocumentData,
} from "@/lib/document-helpers";

export {
  DOC_LABEL,
  PAYMENT_LABELS,
  STATUS_LABELS,
  interpolateTemplate,
  amountWordsPrefix,
  amountInWords,
  type PrintDocumentData,
} from "@/lib/document-helpers";

/** DocType Prisma → code DocumentTemplate.docType (FAC|DEV|BC|BL|BRC|BR|AC|TKT). */
const TEMPLATE_CODE: Record<DocType, string> = {
  INVOICE: "FAC",
  QUOTE: "DEV",
  ORDER: "BC",
  DELIVERY: "BL",
  CREDIT_NOTE: "AC",
};

async function loadCompanyDocDefaults(companyId: string) {
  const rows = await prisma.companySetting.findMany({
    where: { companyId, key: { in: ["document.header", "document.footer", "document.quote_label", "document.header_image"] } },
    select: { key: true, value: true },
  });
  const map = new Map(rows.map((r) => [r.key, typeof r.value === "string" ? r.value.trim() : ""]));
  return {
    headerText: map.get("document.header") || null,
    footerText: map.get("document.footer") || null,
    quoteLabel: map.get("document.quote_label") || null,
    headerImageUrl: map.get("document.header_image") || null,
  };
}

function mergeTemplateWithCompanyDefaults(
  template: {
    name: string;
    headerText: string | null;
    footerText: string | null;
    legalMentions: string | null;
    showLogo: boolean;
    showPrices: boolean;
  } | null,
  defaults: { headerText: string | null; footerText: string | null },
) {
  if (!template && !defaults.headerText && !defaults.footerText) return null;
  return {
    name: template?.name ?? "Identité société",
    headerText: template?.headerText || defaults.headerText,
    footerText: template?.footerText || defaults.footerText,
    legalMentions: template?.legalMentions ?? null,
    showLogo: template?.showLogo ?? true,
    showPrices: template?.showPrices ?? true,
  };
}

export async function getPrintDocument(documentId: string, companyId: string): Promise<PrintDocumentData | null> {
  const doc = await prisma.salesDocument.findFirst({
    where: { id: documentId, companyId },
    include: {
      lines: {
        orderBy: { id: "asc" },
        include: { item: { select: { sku: true, unit: true } } },
      },
      customer: { select: { name: true, code: true, address: true, phone: true, email: true, paymentTermsDays: true } },
      agency: { select: { name: true, code: true, address: true, phone: true } },
      creator: { select: { name: true } },
      payments: { orderBy: { paidAt: "asc" }, select: { id: true, paidAt: true, method: true, amount: true, reference: true } },
    },
  });
  if (!doc) return null;

  const [companyRow, template, docDefaults, parentDoc, primaryBank] = await Promise.all([
    prisma.company.findUnique({
      where: { id: companyId },
      select: {
        name: true, legalForm: true, taxId: true, rccm: true, shareCapital: true,
        address: true, phone: true, email: true, logoUrl: true, currency: true, country: true,
      },
    }),
    prisma.documentTemplate.findFirst({
      where: {
        companyId,
        docType: TEMPLATE_CODE[doc.type],
      },
      orderBy: [{ isDefault: "desc" }, { updatedAt: "desc" }],
      select: { name: true, headerText: true, footerText: true, legalMentions: true, showLogo: true, showPrices: true },
    }),
    loadCompanyDocDefaults(companyId),
    doc.parentId
      ? prisma.salesDocument.findUnique({ where: { id: doc.parentId }, select: { reference: true, type: true } })
      : Promise.resolve(null),
    prisma.bankAccount.findFirst({
      where: { companyId, isActive: true, OR: [{ agencyId: doc.agencyId }, { agencyId: null }] },
      orderBy: [{ agencyId: "desc" }, { id: "asc" }],
      select: { bankName: true, accountNumber: true },
    }),
  ]);
  if (!companyRow) return null;

  const typeLabel =
    doc.type === "QUOTE" && docDefaults.quoteLabel
      ? docDefaults.quoteLabel
      : DOC_LABEL[doc.type];

  const partyRoleLabel =
    doc.type === "CREDIT_NOTE"
      ? "Avoir émis pour"
      : doc.type === "DELIVERY"
        ? "Livré à"
        : doc.type === "QUOTE"
          ? "Proposition adressée à"
          : "Facturé à";

  const statusLabel =
    doc.type === "QUOTE" && doc.status === "VALIDATED"
      ? "Validé / Envoyé"
      : doc.type === "DELIVERY" && doc.status === "VALIDATED"
        ? "Livré"
        : doc.type === "CREDIT_NOTE" && doc.status === "VALIDATED"
          ? "Validé"
          : STATUS_LABELS[doc.status] ?? doc.status;

  // Vente au client comptoir : le nom saisi de l'acheteur remplace « client comptoir ».
  const { isCounterCustomer } = await import("@/lib/sales");
  const buyer = doc.customer && isCounterCustomer(doc.customer)
    ? await (await import("@/lib/counter-buyers")).documentBuyerMap([doc.id, doc.parentId ?? ""]).then((m) => m.get(doc.id) ?? (doc.parentId ? m.get(doc.parentId) : undefined) ?? null).catch(() => null)
    : null;

  const { getCertification } = await import("@/lib/sfec");
  const cert = doc.type === "INVOICE" || doc.type === "CREDIT_NOTE" ? await getCertification(companyId, doc.id) : null;
  const sfec = cert?.status === "certified"
    ? { signature: cert.signature ?? "", shortSignature: cert.shortSignature ?? "", certificationDate: cert.certificationDate ?? "", qrCode: cert.qrCode ?? "", env: cert.env }
    : null;

  return {
    doc: {
      id: doc.id,
      reference: doc.reference,
      type: doc.type,
      typeLabel,
      status: doc.status,
      statusLabel,
      issueDate: doc.issueDate.toISOString().slice(0, 10),
      dueDate: doc.dueDate ? doc.dueDate.toISOString().slice(0, 10) : null,
      currency: doc.currency,
      subtotal: Number(doc.subtotal),
      discount: Number(doc.discount),
      taxTotal: Number(doc.taxTotal),
      total: Number(doc.total),
      paidAmount: Number(doc.paidAmount),
      paymentMethod: doc.paymentMethod,
      parentReference: parentDoc?.reference ?? null,
      parentTypeLabel: parentDoc ? DOC_LABEL[parentDoc.type] : null,
      creatorName: doc.creator?.name ?? null,
      partyRoleLabel,
      sfec,
    },
    lines: doc.lines.map((l) => ({
      id: l.id,
      sku: l.item?.sku ?? null,
      unit: l.item?.unit?.code ?? null,
      description: l.description,
      quantity: Number(l.quantity),
      unitPrice: Number(l.unitPrice),
      discount: Number(l.discount),
      taxRate: Number(l.taxRate),
      total: Number(l.total),
    })),
    payments: doc.payments.map((p) => ({
      id: p.id,
      date: p.paidAt.toISOString().slice(0, 10),
      method: PAYMENT_LABELS[p.method] ?? p.method,
      amount: Number(p.amount),
      reference: p.reference,
    })),
    customer: doc.customer
      ? {
          name: buyer ? buyer.name : doc.customer.name,
          code: buyer ? `${doc.customer.code} (client comptoir)` : doc.customer.code,
          address: buyer ? null : doc.customer.address,
          phone: buyer ? buyer.phone : doc.customer.phone,
          email: doc.customer.email,
          paymentTermsDays: doc.customer.paymentTermsDays,
        }
      : null,
    agency: doc.agency
      ? { name: doc.agency.name, code: doc.agency.code, address: doc.agency.address, phone: doc.agency.phone }
      : null,
    company: {
      ...companyRow,
      headerImageUrl: docDefaults.headerImageUrl,
      shareCapital: companyRow.shareCapital != null ? Number(companyRow.shareCapital) : null,
      bankName: primaryBank?.bankName ?? null,
      bankAccount: primaryBank?.accountNumber ?? null,
    },
    template: mergeTemplateWithCompanyDefaults(template, docDefaults),
  };
}

export async function getPurchaseOrderPrintDocument(orderId: string, companyId: string): Promise<PrintDocumentData | null> {
  const order = await prisma.purchaseOrder.findFirst({
    where: { id: orderId, companyId },
    include: {
      supplier: true,
      lines: { orderBy: { id: "asc" } },
    },
  });
  if (!order) return null;

  const itemIds = order.lines.map((l) => l.itemId);
  const [companyRow, agency, items, template, docDefaults] = await Promise.all([
    prisma.company.findUnique({
      where: { id: companyId },
      select: {
        name: true, legalForm: true, taxId: true, rccm: true, shareCapital: true,
        address: true, phone: true, email: true, logoUrl: true, currency: true, country: true,
      },
    }),
    prisma.agency.findUnique({ where: { id: order.agencyId }, select: { name: true, code: true, address: true, phone: true } }),
    prisma.item.findMany({ where: { id: { in: itemIds } }, select: { id: true, sku: true, name: true, unit: true } }),
    prisma.documentTemplate.findFirst({
      where: { companyId, docType: "BC" },
      orderBy: [{ isDefault: "desc" }, { updatedAt: "desc" }],
      select: { name: true, headerText: true, footerText: true, legalMentions: true, showLogo: true, showPrices: true },
    }),
    loadCompanyDocDefaults(companyId),
  ]);
  if (!companyRow) return null;
  const itemMap = new Map(items.map((i) => [i.id, i]));

  return {
    doc: {
      id: order.id,
      reference: order.reference,
      type: "PURCHASE_ORDER",
      typeLabel: "BON DE COMMANDE",
      status: order.status,
      statusLabel: STATUS_LABELS[order.status] ?? order.status,
      issueDate: order.orderDate.toISOString().slice(0, 10),
      dueDate: order.expectedAt ? order.expectedAt.toISOString().slice(0, 10) : null,
      currency: companyRow.currency,
      subtotal: Number(order.total),
      discount: 0,
      taxTotal: 0,
      total: Number(order.total),
      paidAmount: 0,
      paymentMethod: null,
      partyRoleLabel: "Fournisseur",
    },
    lines: order.lines.map((l) => {
      const it = itemMap.get(l.itemId);
      const qty = Number(l.quantity);
      const pu = Number(l.unitPrice);
      return {
        id: l.id,
        sku: it?.sku ?? null,
        unit: it?.unit?.code ?? null,
        description: it?.name ?? "Article",
        quantity: qty,
        unitPrice: pu,
        discount: 0,
        taxRate: 0,
        total: qty * pu,
      };
    }),
    customer: {
      name: order.supplier.name,
      code: order.supplier.code,
      address: order.supplier.address,
      phone: order.supplier.phone,
      email: order.supplier.email,
      paymentTermsDays: order.supplier.paymentTermsDays,
    },
    agency,
    company: {
      ...companyRow,
      headerImageUrl: docDefaults.headerImageUrl,
      shareCapital: companyRow.shareCapital != null ? Number(companyRow.shareCapital) : null,
    },
    template: mergeTemplateWithCompanyDefaults(template, docDefaults),
  };
}

export async function getSupplierInvoicePrintDocument(invoiceId: string, companyId: string): Promise<PrintDocumentData | null> {
  const inv = await prisma.supplierInvoice.findFirst({
    where: { id: invoiceId, companyId },
    include: {
      supplier: true,
      payments: { orderBy: { paidAt: "asc" } },
    },
  });
  if (!inv) return null;

  const [companyRow, agency, docDefaults] = await Promise.all([
    prisma.company.findUnique({
      where: { id: companyId },
      select: {
        name: true, legalForm: true, taxId: true, rccm: true, shareCapital: true,
        address: true, phone: true, email: true, logoUrl: true, currency: true, country: true,
      },
    }),
    prisma.agency.findUnique({ where: { id: inv.agencyId }, select: { name: true, code: true, address: true, phone: true } }),
    loadCompanyDocDefaults(companyId),
  ]);
  if (!companyRow) return null;

  return {
    doc: {
      id: inv.id,
      reference: inv.reference,
      type: "SUPPLIER_INVOICE",
      typeLabel: "FACTURE FOURNISSEUR",
      status: inv.status,
      statusLabel: STATUS_LABELS[inv.status] ?? inv.status,
      issueDate: inv.invoiceDate.toISOString().slice(0, 10),
      dueDate: inv.dueDate ? inv.dueDate.toISOString().slice(0, 10) : null,
      currency: companyRow.currency,
      subtotal: Number(inv.total),
      discount: 0,
      taxTotal: 0,
      total: Number(inv.total),
      paidAmount: Number(inv.paidAmount),
      paymentMethod: null,
      partyRoleLabel: "Fournisseur",
    },
    lines: [
      {
        id: inv.id,
        sku: inv.reference,
        unit: "lot",
        description: `Facture fournisseur ${inv.reference} — ${inv.supplier.name}`,
        quantity: 1,
        unitPrice: Number(inv.total),
        discount: 0,
        taxRate: 0,
        total: Number(inv.total),
      },
    ],
    payments: inv.payments.map((p) => ({
      id: p.id,
      date: p.paidAt.toISOString().slice(0, 10),
      method: PAYMENT_LABELS[p.method] ?? p.method,
      amount: Number(p.amount),
      reference: p.reference,
    })),
    customer: {
      name: inv.supplier.name,
      code: inv.supplier.code,
      address: inv.supplier.address,
      phone: inv.supplier.phone,
      email: inv.supplier.email,
      paymentTermsDays: inv.supplier.paymentTermsDays,
    },
    agency,
    company: {
      ...companyRow,
      headerImageUrl: docDefaults.headerImageUrl,
      shareCapital: companyRow.shareCapital != null ? Number(companyRow.shareCapital) : null,
    },
    template: mergeTemplateWithCompanyDefaults(null, docDefaults),
  };
}
