import Link from "next/link";
import type { CSSProperties } from "react";
import { Landmark, Percent, TrendingDown, TrendingUp, Wallet, type LucideIcon } from "lucide-react";
import type { Kpi } from "@/lib/demo-data";
import { Sparkline } from "@/components/charts";

const KPI_ICONS: Record<Kpi["icon"], LucideIcon> = {
  cash: Wallet,
  margin: Percent,
  receivable: TrendingUp,
  payable: TrendingDown,
  treasury: Landmark,
};

const KPI_SPARK: Record<Kpi["icon"], number[]> = {
  cash: [38, 39, 41, 40, 44, 46, 48.2],
  margin: [19.8, 20.4, 20.9, 21.3, 21.6, 22.0, 22.4],
  receivable: [7.9, 8.2, 8.4, 8.8, 9.0, 9.2, 9.4],
  payable: [7.4, 7.1, 6.9, 6.7, 6.5, 6.3, 6.1],
  treasury: [12.8, 13.4, 13.9, 14.5, 15.0, 15.3, 15.7],
};

const SPARK_COLORS: Record<Kpi["icon"], string> = {
  cash: "#4f46e5",
  margin: "#0e9384",
  receivable: "#6d4fc2",
  payable: "#b45309",
  treasury: "#12805c",
};

export function KpiCard({ kpi }: { kpi: Kpi }) {
  const Icon = KPI_ICONS[kpi.icon];
  const positive = kpi.trend >= 0;
  return (
    <article className={`kpi tone-${kpi.tone}`}>
      <div className="kpi-top">
        <span className="kpi-label">{kpi.label}</span>
        <span className={`kpi-icon ${kpi.tone}`}><Icon size={16} strokeWidth={2} /></span>
      </div>
      <div className="kpi-value num">
        {kpi.value}
        {kpi.unit && <span className="kpi-unit"> {kpi.unit}</span>}
      </div>
      <div className="kpi-foot">
        <span className={`trend ${positive ? "up" : "down"}`}>
          {positive ? "▲" : "▼"} {kpi.trendLabel ?? `${Math.abs(kpi.trend).toLocaleString("fr-FR")}%`}
        </span>
        <Sparkline values={KPI_SPARK[kpi.icon]} color={SPARK_COLORS[kpi.icon]} width={76} height={26} />
      </div>
      <div className="kpi-note">{kpi.note}</div>
    </article>
  );
}

/**
 * KPI « décision » (tendance dashboards 2026) : valeur, delta vs période,
 * sparkline optionnelle, note. `tone` colore l'accent via --mod.
 */
export function Stat({ label, value, unit, sub, note, delta, icon: Icon, tone, spark, sparkColor }: {
  label: string;
  value: React.ReactNode;
  unit?: string;
  sub?: string;
  note?: string;
  delta?: { direction: "up" | "down" | "flat"; label: string };
  icon?: LucideIcon;
  tone?: string;
  spark?: number[];
  sparkColor?: string;
}) {
  const arrow = delta?.direction === "up" ? "▲" : delta?.direction === "down" ? "▼" : "•";
  return (
    <article className="stat" style={tone ? ({ "--mod": tone } as CSSProperties) : undefined}>
      <div className="stat-top">
        <span className="stat-label">{label}</span>
        {Icon && <span className="stat-icon"><Icon size={16} strokeWidth={2} /></span>}
      </div>
      <div className="stat-value num">
        {value}
        {unit && <span className="stat-unit"> {unit}</span>}
      </div>
      {sub && <div className="stat-sub">{sub}</div>}
      {(delta || note || (spark && sparkColor)) && (
        <div className="stat-foot">
          {delta ? (
            <span className={`delta ${delta.direction}`}>{arrow} {delta.label}</span>
          ) : note ? (
            <span className="stat-note">{note}</span>
          ) : (
            <span />
          )}
          {spark && sparkColor && (
            <Sparkline values={spark} color={sparkColor} width={76} height={24} />
          )}
        </div>
      )}
    </article>
  );
}

export function Card({ title, subtitle, link, children, className = "" }: {
  title?: string;
  subtitle?: string;
  link?: { href: string; label: string };
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section className={`card ${className}`}>
      {(title || link) && (
        <header className="card-head">
          <div>
            {title && <h2>{title}</h2>}
            {subtitle && <p>{subtitle}</p>}
          </div>
          {link && <Link className="head-link" href={link.href}>{link.label} →</Link>}
        </header>
      )}
      <div className="card-body">{children}</div>
    </section>
  );
}
