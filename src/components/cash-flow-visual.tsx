import { ArrowRight, type LucideIcon } from "lucide-react";
import { amount } from "@/lib/format";

/** Trajet de l'argent : origine → destination, animé dès qu'un montant est saisi. */
export function CashFlowVisual({ from, to, value, unit = "FCFA", empty = "Montant" }: {
  from: { icon: LucideIcon; label: string; name: string };
  to: { icon: LucideIcon; label: string; name: string };
  value: number;
  unit?: string;
  /** Texte affiché tant que la valeur est nulle. */
  empty?: string;
}) {
  const live = value > 0;
  return (
    <div className={`cash-flow${live ? " is-live" : ""}`}>
      <Node {...from} />
      <div className="cash-flow-track">
        <b key={value} className="num">{live ? `${amount(value)} ${unit}` : empty}</b>
        <span className="cash-flow-line" aria-hidden="true"><i /><i /><i /><ArrowRight size={16} /></span>
      </div>
      <Node {...to} />
    </div>
  );
}

function Node({ icon: Icon, label, name }: { icon: LucideIcon; label: string; name: string }) {
  return (
    <div className="cash-flow-node">
      <span key={name} className="cash-flow-icon"><Icon size={22} strokeWidth={1.8} /></span>
      <small>{label}</small>
      <b key={`n-${name}`}>{name}</b>
    </div>
  );
}
