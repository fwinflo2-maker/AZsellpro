// Saisie de facture gardée sur le poste (navigateur), pour ne rien ressaisir
// après une coupure. Une saisie « interrompue » est ensuite enregistrée en
// brouillon sur le serveur (components/invoice-draft-sync.tsx).

import type { SalesDocPayload } from "@/app/(app)/ventes/actions";

export interface InvoiceDraft {
  id: string;
  updatedAt: number;
  /** Coupure ou session perdue pendant la saisie. */
  interrupted: boolean;
  /** Client (ou acheteur), pour la liste des saisies en cours. */
  label?: string;
  /** Heure d'un envoi resté sans réponse (évite de créer la facture deux fois). */
  submittedAt?: number;
  form: {
    customerId: string; agencyId: string; issueDate: string; dueDate: string; dueDateTouched: boolean;
    paymentMethod: string; salesRepId: string; buyerName: string; buyerPhone: string; advance: string;
    parent: { id: string; customerId: string } | null;
    lines: { key: number; itemId: string; description: string; quantity: number; unitPrice: number; discount: number }[];
  };
  payload: SalesDocPayload;
}

const key = (userId: string) => `azp.invoice.drafts.${userId}`;

/** La liste des saisies a changé (synchronisation). */
export const DRAFTS_EVENT = "azp:drafts";

/**
 * Réunit les saisies de ce poste et celles du serveur (la plus récente
 * l'emporte) ; celles terminées sur un autre poste sont oubliées ici.
 */
export function mergeServerDrafts(userId: string, server: { drafts: InvoiceDraft[]; done: string[] }): InvoiceDraft[] {
  const local = loadInvoiceDrafts(userId).filter((d) => !server.done.includes(d.id));
  write(userId, local);
  const all = new Map(server.drafts.map((d) => [d.id, d]));
  for (const d of local) if (d.updatedAt >= (all.get(d.id)?.updatedAt ?? 0)) all.set(d.id, d);
  return [...all.values()].sort((a, b) => b.updatedAt - a.updatedAt);
}

/** Les plus récentes d'abord. */
export function loadInvoiceDrafts(userId: string): InvoiceDraft[] {
  try {
    const list = JSON.parse(window.localStorage.getItem(key(userId)) ?? "[]") as InvoiceDraft[];
    return Array.isArray(list) ? list.sort((a, b) => b.updatedAt - a.updatedAt) : [];
  } catch {
    return [];
  }
}

function write(userId: string, list: InvoiceDraft[]) {
  try {
    window.localStorage.setItem(key(userId), JSON.stringify(list.slice(0, 10)));
  } catch {
    // Stockage indisponible (navigation privée) : la saisie reste à l'écran.
  }
}

export function saveInvoiceDraft(userId: string, draft: InvoiceDraft) {
  write(userId, [draft, ...loadInvoiceDrafts(userId).filter((d) => d.id !== draft.id)]);
}

export function removeInvoiceDraft(userId: string, id: string) {
  write(userId, loadInvoiceDrafts(userId).filter((d) => d.id !== id));
}
