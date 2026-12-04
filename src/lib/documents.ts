// Documents imprimables (factures, devis, BL, avoirs) — PROMPT E §6.
// Charge un SalesDocument avec société, client, agence et modèle de document,
// puis le composant <PrintDocument> produit une feuille prête pour PDF.

import { prisma } from "@/lib/prisma";
import type { DocType } from "@prisma/client";

/** DocType Prisma → code DocumentTemplate.docType (FAC|DEV|BC|BL|BRC|BR|AC|TKT). */
const TEMPLATE_CODE: Record<DocType, string> = {
  INVOICE: "FAC",
  QUOTE: "DEV",
  ORDER: "BC",
  DELIVERY: "BL",
  CREDIT_NOTE: "AC",
};

const DOC_LABEL: Record<DocType, string> = {
  INVOICE: "FACTURE",
  QUOTE: "DEVIS",
  ORDER: "BON DE COMMANDE",
  DELIVERY: "BON DE LIVRAISON",
  CREDIT_NOTE: "AVOIR",
};

export interface PrintDocumentData {
  doc: {
    id: string;
    reference: string;
    type: DocType;
    typeLabel: string;
    status: string;
    issueDate: string; // ISO date
    dueDate: string | null;
    currency: string;
    subtotal: number;
    discount: number;
    taxTotal: number;
    total: number;
    paidAmount: number;
    paymentMethod: string | null;
  };
  lines: {
    id: string;
    description: string;
    quantity: number;
    unitPrice: number;
    discount: number;
    taxRate: number;
    total: number;
  }[];
  customer: {
    name: string;
    code: string;
    address: string | null;
    phone: string | null;
    email: string | null;
  } | null;
  agency: { name: string; code: string; address: string | null } | null;
  company: {
    name: string;
    legalForm: string | null;
    taxId: string | null;
    rccm: string | null;
    shareCapital: number | null;
    address: string | null;
    phone: string | null;
    email: string | null;
    logoUrl: string | null;
    currency: string;
    country: string;
  };
  template: {
    name: string;
    headerText: string | null;
    footerText: string | null;
    legalMentions: string | null;
    showLogo: boolean;
    showPrices: boolean;
  } | null;
}

export { DOC_LABEL };

export async function getPrintDocument(documentId: string, companyId: string): Promise<PrintDocumentData | null> {
  const doc = await prisma.salesDocument.findFirst({
    where: { id: documentId, companyId },
    include: {
      lines: { orderBy: { id: "asc" } },
      customer: { select: { name: true, code: true, address: true, phone: true, email: true } },
      agency: { select: { name: true, code: true, address: true } },
    },
  });
  if (!doc) return null;

  const companyRow = await prisma.company.findUnique({
    where: { id: companyId },
    select: {
      name: true, legalForm: true, taxId: true, rccm: true, shareCapital: true,
      address: true, phone: true, email: true, logoUrl: true, currency: true, country: true,
    },
  });
  if (!companyRow) return null;

  const template = await prisma.documentTemplate.findFirst({
    where: {
      companyId,
      docType: TEMPLATE_CODE[doc.type],
      OR: [{ isDefault: true }, {}],
    },
    orderBy: [{ isDefault: "desc" }, { updatedAt: "desc" }],
    select: { name: true, headerText: true, footerText: true, legalMentions: true, showLogo: true, showPrices: true },
  });

  return {
    doc: {
      id: doc.id,
      reference: doc.reference,
      type: doc.type,
      typeLabel: DOC_LABEL[doc.type],
      status: doc.status,
      issueDate: doc.issueDate.toISOString().slice(0, 10),
      dueDate: doc.dueDate ? doc.dueDate.toISOString().slice(0, 10) : null,
      currency: doc.currency,
      subtotal: Number(doc.subtotal),
      discount: Number(doc.discount),
      taxTotal: Number(doc.taxTotal),
      total: Number(doc.total),
      paidAmount: Number(doc.paidAmount),
      paymentMethod: doc.paymentMethod,
    },
    lines: doc.lines.map((l) => ({
      id: l.id,
      description: l.description,
      quantity: Number(l.quantity),
      unitPrice: Number(l.unitPrice),
      discount: Number(l.discount),
      taxRate: Number(l.taxRate),
      total: Number(l.total),
    })),
    customer: doc.customer
      ? { name: doc.customer.name, code: doc.customer.code, address: doc.customer.address, phone: doc.customer.phone, email: doc.customer.email }
      : null,
    agency: doc.agency ? { name: doc.agency.name, code: doc.agency.code, address: doc.agency.address } : null,
    company: {
      ...companyRow,
      shareCapital: companyRow.shareCapital != null ? Number(companyRow.shareCapital) : null,
    },
    template,
  };
}
