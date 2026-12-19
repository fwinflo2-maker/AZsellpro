import { amount, dateFr } from "@/lib/format";
import type { DocType } from "@prisma/client";

export const DOC_LABEL: Record<DocType, string> = {
  INVOICE: "FACTURE",
  QUOTE: "DEVIS",
  ORDER: "BON DE COMMANDE",
  DELIVERY: "BON DE LIVRAISON",
  CREDIT_NOTE: "AVOIR",
};

export const PAYMENT_LABELS: Record<string, string> = {
  cash: "Espèces",
  bank: "Virement bancaire",
  mobile_money: "Mobile Money",
  check: "Chèque",
  avoir: "Avoir",
};

export const STATUS_LABELS: Record<string, string> = {
  PAID: "Payée",
  VALIDATED: "Validée",
  PARTIALLY_PAID: "Partiellement payée",
  PARTIAL: "Partiellement payée",
  DRAFT: "Brouillon",
  CANCELLED: "Annulée",
  ORDERED: "Commandée",
  PARTIALLY_RECEIVED: "Réception partielle",
  RECEIVED: "Réceptionnée",
  INVOICED: "Facturée",
  UNPAID: "Impayée",
};

export interface PrintDocumentData {
  doc: {
    id: string;
    reference: string;
    type: DocType | "PURCHASE_ORDER" | "SUPPLIER_INVOICE";
    typeLabel: string;
    status: string;
    statusLabel: string;
    issueDate: string; // ISO date
    dueDate: string | null;
    currency: string;
    subtotal: number;
    discount: number;
    taxTotal: number;
    /** Centimes additionnels à la TVA (0 ou absent = aucun). */
    centimes?: number;
    total: number;
    paidAmount: number;
    /** Solde du compte client (factures) : + avance non servie, − le client doit. */
    accountBalance?: number | null;
    paymentMethod: string | null;
    parentReference?: string | null;
    parentTypeLabel?: string | null;
    creatorName?: string | null;
    partyRoleLabel?: string;
    /** Certification SFEC (Congo, DGID) — imprimée sur la facture si présente. */
    sfec?: { signature: string; shortSignature: string; certificationDate: string; qrCode: string; env: "sandbox" | "production" } | null;
  };
  lines: {
    id: string;
    sku?: string | null;
    unit?: string | null;
    description: string;
    quantity: number;
    unitPrice: number;
    discount: number;
    taxRate: number;
    total: number;
  }[];
  payments?: {
    id: string;
    date: string;
    method: string;
    amount: number;
    reference: string | null;
  }[];
  customer: {
    name: string;
    code: string;
    address: string | null;
    phone: string | null;
    email: string | null;
    paymentTermsDays?: number | null;
  } | null;
  agency: { name: string; code: string; address: string | null; phone?: string | null } | null;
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
    /** Bannière d'en-tête (papier à en-tête) — remplace le bloc logo/raison sociale. */
    headerImageUrl?: string | null;
    /** Modèle de document choisi (clé `document.pdf_template`). */
    pdfTemplate?: { id: string; color?: string | null } | null;
    currency: string;
    country: string;
    bankName?: string | null;
    bankAccount?: string | null;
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

/** Remplace les variables {client}, {reference}, {date}, {total}, {echeance}, {agence}, {societe}. */
export function interpolateTemplate(text: string | null | undefined, data: PrintDocumentData): string | null {
  if (!text) return null;
  const totalFormatted = `${amount(data.doc.total)} ${data.doc.currency}`.replace(/[\u202f\u00a0]/g, " ");
  return text
    .replace(/\{client\}/gi, data.customer?.name ?? "Client de passage")
    .replace(/\{reference\}/gi, data.doc.reference)
    .replace(/\{date\}/gi, dateFr(data.doc.issueDate))
    .replace(/\{echeance\}/gi, data.doc.dueDate ? dateFr(data.doc.dueDate) : "À réception")
    .replace(/\{total\}/gi, totalFormatted)
    .replace(/\{agence\}/gi, data.agency?.name ?? data.company.name)
    .replace(/\{societe\}/gi, data.company.name);
}

/** Libellé d'arrêté en lettres adapté au type de document. */
export function amountWordsPrefix(type: PrintDocumentData["doc"]["type"]): string {
  switch (type) {
    case "QUOTE":
      return "Arrêté le présent devis à la somme de :";
    case "ORDER":
    case "PURCHASE_ORDER":
      return "Arrêté le présent bon de commande à la somme de :";
    case "DELIVERY":
      return "Arrêté le présent bon de livraison à la somme de :";
    case "CREDIT_NOTE":
      return "Arrêté le présent avoir à la somme de :";
    default:
      return "Arrêtée la présente facture à la somme de :";
  }
}

/** Montant en lettres (français, FCFA / devise). */
export function amountInWords(total: number, currency = "XAF"): string {
  const n = Math.round(Math.abs(total));
  const unitName = currency === "EUR" ? "euros" : currency === "USD" ? "dollars" : "francs CFA";
  const singleUnit = currency === "EUR" ? "euro" : currency === "USD" ? "dollar" : "franc CFA";
  if (n === 0) return `zéro ${singleUnit}`;
  const units = [
    "", "un", "deux", "trois", "quatre", "cinq", "six", "sept", "huit", "neuf",
    "dix", "onze", "douze", "treize", "quatorze", "quinze", "seize", "dix-sept", "dix-huit", "dix-neuf",
  ];
  const tens = ["", "", "vingt", "trente", "quarante", "cinquante", "soixante", "soixante", "quatre-vingt", "quatre-vingt"];
  function under100(x: number): string {
    if (x < 20) return units[x];
    const t = Math.floor(x / 10);
    const r = x % 10;
    if (t === 7 || t === 9) {
      if (r === 1 && t === 7) return "soixante et onze";
      return `${tens[t]}-${under100(10 + r)}`;
    }
    if (r === 1 && t !== 8) return `${tens[t]} et un`;
    return `${tens[t]}${r ? `-${units[r]}` : t === 8 ? "s" : ""}`;
  }
  function under1000(x: number): string {
    const h = Math.floor(x / 100);
    const r = x % 100;
    const parts: string[] = [];
    if (h) parts.push(h === 1 ? "cent" : `${units[h]} cent${r ? "" : "s"}`);
    if (r) parts.push(under100(r));
    return parts.join(" ");
  }
  function chunk(x: number): string {
    const b = Math.floor(x / 1_000_000_000);
    const m = Math.floor((x % 1_000_000_000) / 1_000_000);
    const k = Math.floor((x % 1_000_000) / 1000);
    const rest = x % 1000;
    const parts: string[] = [];
    if (b) parts.push(`${under1000(b)} milliard${b > 1 ? "s" : ""}`);
    if (m) parts.push(`${under1000(m)} million${m > 1 ? "s" : ""}`);
    if (k) parts.push(k === 1 ? "mille" : `${under1000(k)} mille`);
    if (rest) parts.push(under1000(rest));
    return parts.join(" ");
  }
  const words = chunk(n).trim();
  const de = n >= 1_000_000 && n % 1_000_000 === 0 ? "de " : "";
  const s = `${words} ${de}${n === 1 ? singleUnit : unitName}`.trim();
  return s.charAt(0).toUpperCase() + s.slice(1);
}
