// Types et libellés partagés par les fenêtres Ventes.

export interface SalesDocLine {
  itemId: string | null;
  description: string;
  quantity: number;
  unitPrice: number;
  discount: number;
  taxRate: number;
}

export interface SalesDoc {
  id: string;
  reference: string;
  type: string;
  typeLabel: string;
  customer: string;
  customerId: string;
  date: string;
  dueDate: string;
  total: number;
  paid: number;
  status: string;
  statusKey: string;
  agency: string;
  agencyId: string;
  agencyCode: string;
  lineItems: SalesDocLine[];
  parentId: string | null;
}

export const STATUS_PILL: Record<string, string> = {
  PAID: "green", PARTIALLY_PAID: "blue", VALIDATED: "teal", DRAFT: "gray", CANCELLED: "red",
};

/** Facture sur laquelle un règlement client peut être saisi. */
export const isPayable = (d: SalesDoc) =>
  d.type === "INVOICE" && (d.statusKey === "VALIDATED" || d.statusKey === "PARTIALLY_PAID") && d.total - d.paid > 0.01;

/** Facture sur laquelle un avoir (retour client) peut être émis. */
export const isCreditable = (d: SalesDoc) =>
  d.type === "INVOICE" && ["VALIDATED", "PARTIALLY_PAID", "PAID"].includes(d.statusKey);
