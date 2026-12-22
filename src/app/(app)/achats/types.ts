// Types et libellés partagés par les fenêtres Achats.

export interface OrderLine { id: string; item: string; quantity: number; received: number; unitPrice: number }
export interface Order {
  id: string; reference: string; supplier: string; supplierId: string;
  date: string; expected: string; total: number; status: string; agency: string;
  lines: OrderLine[];
}
export interface SupplierInvoice {
  id: string; reference: string; supplier: string; date: string; dueDate: string;
  total: number; paid: number; status: string;
  supplierId: string; agencyId: string;
}

export const ORDER_PILL: Record<string, string> = {
  DRAFT: "gray", ORDERED: "blue", PARTIALLY_RECEIVED: "amber",
  RECEIVED: "teal", INVOICED: "violet", PAID: "green", CANCELLED: "red",
};
export const ORDER_LABEL: Record<string, string> = {
  DRAFT: "Brouillon", ORDERED: "Commandée", PARTIALLY_RECEIVED: "Réception partielle",
  RECEIVED: "Réceptionnée", INVOICED: "Facturée", PAID: "Payée", CANCELLED: "Annulée",
};
export const INV_PILL: Record<string, string> = { UNPAID: "red", PARTIAL: "amber", PAID: "green" };
export const INV_LABEL: Record<string, string> = { UNPAID: "Impayée", PARTIAL: "Partielle", PAID: "Payée" };

/** Commande dont des articles reçus peuvent être retournés au fournisseur. */
export const isReturnable = (o: Order) =>
  ["PARTIALLY_RECEIVED", "RECEIVED", "INVOICED"].includes(o.status) && o.lines.some((l) => l.received > 0);
