import {
  BadgeDollarSign,
  Banknote,
  Coins,
  Landmark,
  Package,
  Percent,
  ReceiptText,
  TrendingDown,
  TrendingUp,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";

import { fcfa } from "@/lib/format";

/**
 * Rail d'indicateurs — colonne bleue étroite façon « accueil GePhone » :
 * libellé au-dessus, valeur en gros dessous. Les blocs alternent bleu
 * (surtinté) / blanc, comme sur la maquette.
 *
 * Les valeurs proviennent de `getSupervision` : aucun chiffre statique.
 */
export interface RailItem {
  key: string;
  label: string;
  value: string;
  icon: LucideIcon;
  /** Bloc surligné (fond bleu pleine). */
  emphasis?: boolean;
}

export function DashboardRail({ items, footer }: { items: RailItem[]; footer?: React.ReactNode }) {
  return (
    <aside className="kpi-rail" aria-label="Indicateurs clés">
      <div className="kpi-rail-scroll">
        {items.map((it) => (
          <div key={it.key} className={`kpi-rail-item ${it.emphasis ? "is-emphasis" : ""}`}>
            <span className="kpi-rail-label">{it.label}</span>
            <span className="kpi-rail-value num">{it.value}</span>
          </div>
        ))}
      </div>
      {footer && <div className="kpi-rail-foot">{footer}</div>}
    </aside>
  );
}

/** Construit le rail à partir des agrégats de supervision. */
export function buildRail(k: {
  ca: { value: number; count: number };
  achats: { value: number; count: number };
  encaissements: { value: number; count: number };
  expenses: { value: number; count: number };
  receivable: number;
  payable: number;
  stockValue: number;
  treasury: number;
  pending: number;
  marge: number;
  quantity: number;
}): RailItem[] {
  return [
    { key: "ca", label: "Ventes (période)", value: fcfa(k.ca.value, true), icon: TrendingUp, emphasis: true },
    { key: "qty", label: "Quantité vendue", value: k.quantity.toLocaleString("fr-FR"), icon: Package },
    { key: "achats", label: "Achats (période)", value: fcfa(k.achats.value, true), icon: Package },
    { key: "enc", label: "Encaissements", value: fcfa(k.encaissements.value, true), icon: Banknote },
    { key: "rec", label: "Créances", value: fcfa(k.receivable, true), icon: ReceiptText },
    { key: "pay", label: "Dettes", value: fcfa(k.payable, true), icon: TrendingDown },
    { key: "stock", label: "Valeur du stock", value: fcfa(k.stockValue, true), icon: Coins },
    { key: "expenses", label: "Charges", value: fcfa(k.expenses.value, true), icon: BadgeDollarSign },
    { key: "treso", label: "En caisse / banque", value: fcfa(k.treasury, true), icon: Landmark, emphasis: true },
    { key: "marge", label: "Marge brute", value: fcfa(k.marge, true), icon: Percent, emphasis: true },
    { key: "pl", label: "Résultat période", value: fcfa(k.ca.value - k.achats.value, true), icon: TrendingUp },
    { key: "pending", label: "En attente", value: String(k.pending), icon: BadgeDollarSign },
  ];
}
