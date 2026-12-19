// Types partagés par les fenêtres du domaine Stock
// (Articles, Stock, Transferts, Mise à jour des prix, Ajustements).

export interface AgencyCol {
  id: string;
  name: string;
  code: string;
}

export interface ItemOption {
  id: string;
  /** « SKU · Désignation » — pour les listes déroulantes. */
  name: string;
  rawName: string;
  sku: string;
  barcode: string | null;
  categoryName: string;
  type: "PRODUCT" | "SERVICE";
  /** 0 si l'utilisateur n'a pas le droit de voir le prix d'achat. */
  purchasePrice: number;
  salePrice: number;
  minStock: number;
  /** Taxe propre à l'article (null = TVA par défaut). */
  taxRateId: string | null;
}

export interface Movement {
  id: string;
  date: string;
  item: string;
  sku: string;
  agencyCode: string;
  direction: string;
  quantity: number;
  reason: string;
  reasonLabel: string;
  reference: string | null;
  /** Client (vente, avoir) ou fournisseur (achat, retour) du document. */
  party?: string | null;
}

export const MOVEMENT_REASON_LABEL: Record<string, string> = {
  sale: "Vente",
  purchase: "Achat",
  purchase_return: "Retour fournisseur",
  credit_note: "Avoir client",
  transfer: "Transfert",
  inventory: "Inventaire",
  adjustment: "Ajustement",
  initial: "Stock initial",
  pos_sync: "Vente caisse (synchro)",
  sync_adjustment: "Ajustement (synchro)",
};
