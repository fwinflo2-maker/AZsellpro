import { connection } from "next/server";
import { redirect } from "next/navigation";
import Link from "next/link";
import {
  Activity, AlertTriangle, ArrowRight, Banknote, BookOpen, Building2,
  Clock, FileText, Landmark, Package, ReceiptText, Scale, ShieldCheck,
  ShoppingCart, TrendingUp, Truck, Users, Wallet,
} from "lucide-react";
import { getSessionContext } from "@/lib/session";
import { getWorkspace, type TableCell, type WorkspaceChart, type WorkspaceData } from "@/lib/workspaces";
import { SalesChart, DonutChart } from "@/components/charts";
import { Stat } from "@/components/ui";
import { fcfa } from "@/lib/format";

export const instant = false;

const ICONS: Record<string, typeof Wallet> = {
  users: Users, building: Building2, shield: ShieldCheck, alert: AlertTriangle,
  clock: Clock, bell: FileText, trend: TrendingUp, cash: Banknote, cart: ShoppingCart,
  receipt: ReceiptText, wallet: Wallet, bank: Landmark, package: Package,
  truck: Truck, file: FileText, activity: Activity, scale: Scale, book: BookOpen,
};

const PILL: Record<string, string> = {
  green: "green", amber: "amber", red: "red", blue: "blue", gray: "gray",
};

function CellView({ cell }: { cell: TableCell }) {
  if (typeof cell === "string") return <>{cell}</>;
  if (cell.pill) return <span className={`pill ${PILL[cell.pill] ?? "gray"}`}><i />{cell.text}</span>;
  return <>{cell.text}</>;
}

const DONUT_COLORS = ["#4f46e5", "#0e9384", "#6d4fc2", "#f59f00", "#e5484d", "#64748b"];
const HB_TONES = { green: "#12B886", red: "#E5484D", blue: "#4F46E5" } as const;

function HBars({ chart }: { chart: Extract<WorkspaceChart, { kind: "hbars" }> }) {
  const maxAbs = Math.max(1, ...chart.rows.map((r) => Math.abs(r.value)));
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      {chart.rows.map((r) => {
        const w = Math.max(2, (Math.abs(r.value) / maxAbs) * 100);
        const color = HB_TONES[r.tone ?? "blue"];
        return (
          <div key={r.name}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: 5 }}>
              <b style={{ color: "var(--ink-2)", fontSize: 12.5, fontWeight: 640 }}>{r.name}</b>
              <span className="num" style={{ fontSize: 12.5, fontWeight: 750, color: r.value < 0 ? "var(--red)" : "var(--ink)" }}>
                {r.value < 0 ? "−" : ""}{chart.money ? fcfa(Math.abs(r.value), true) : Math.abs(r.value).toLocaleString("fr-FR")}
              </span>
            </div>
            <div className="meter">
              <i style={{ width: `${w}%`, background: color, opacity: 0.9 }} />
            </div>
          </div>
        );
      })}
      {chart.rows.length === 0 && <p style={{ color: "var(--muted)", fontSize: 12, textAlign: "center" }}>Aucune donnée.</p>}
    </div>
  );
}

function ChartCard({ chart }: { chart: WorkspaceChart }) {
  return (
    <article className="card">
      <header className="card-head">
        <div>
          <h2>{chart.title}</h2>
          {chart.caption && <p>{chart.caption}</p>}
        </div>
      </header>
      <div className="card-body">
        {chart.kind === "area" && <SalesChart data={chart.data} />}
        {chart.kind === "donut" && (
          <div style={{ display: "flex", flexDirection: "column", gap: 14, alignItems: "center" }}>
            <DonutChart data={chart.data} />
            <div style={{ width: "100%", display: "flex", flexDirection: "column", gap: 8 }}>
              {chart.data.map((d, i) => (
                <div key={d.label} style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12 }}>
                  <i style={{ width: 10, height: 10, borderRadius: 3, background: DONUT_COLORS[i % DONUT_COLORS.length], flexShrink: 0 }} />
                  <span className="cell-strong" style={{ flex: 1 }}>{d.label}</span>
                  <span className="cell-muted num">{d.share} %</span>
                  <span className="num" style={{ fontWeight: 650, minWidth: 80, textAlign: "right" }}>{fcfa(d.value, true)}</span>
                </div>
              ))}
              {chart.data.length === 0 && <p style={{ color: "var(--muted)", fontSize: 12, textAlign: "center" }}>Aucune vente sur la période.</p>}
            </div>
          </div>
        )}
        {chart.kind === "hbars" && <HBars chart={chart} />}
      </div>
    </article>
  );
}

function Kpi({ kpi }: { kpi: WorkspaceData["kpis"][number] }) {
  const Icon = ICONS[kpi.icon] ?? Wallet;
  const display = typeof kpi.value === "number"
    ? kpi.money ? fcfa(kpi.value, true) : kpi.value.toLocaleString("fr-FR")
    : kpi.value;
  return (
    <Stat
      label={kpi.label}
      value={display}
      sub={kpi.sub}
      icon={Icon}
    />
  );
}

export default async function EspacePage() {
  await connection();
  const ctx = await getSessionContext();
  if (!ctx) redirect("/connexion");

  const ws = await getWorkspace(ctx);

  // L'administrateur n'a pas d'espace métier : son accueil est la console d'administration.
  if (ws.role === "admin") redirect("/administration");

  return (
    <div className="page-stack" style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <header className="page-head">
        <div>
          <span className="eyebrow">{ctx.profile.roleLabel}{ctx.agency ? ` · ${ctx.agency.code}` : ""}</span>
          <h1>{ws.title}</h1>
          <p>{ws.subtitle}</p>
        </div>
        {ctx.can("reports", "view") && (
          <Link className="btn btn-secondary btn-sm" href="/dashboard">Supervision →</Link>
        )}
      </header>

      <section className="grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))" }}>
        {ws.kpis.map((k) => <Kpi key={k.label} kpi={k} />)}
      </section>

      {ws.charts && ws.charts.length > 0 && (
        <section className="grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(340px, 1fr))" }}>
          {ws.charts.map((c) => <ChartCard key={c.title} chart={c} />)}
        </section>
      )}

      {ws.alerts.length > 0 && (
        <section className="card">
          <header className="card-head"><div><h2>Points d&apos;attention</h2></div></header>
          <div className="card-body" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {ws.alerts.map((a, i) => (
              <div className="alert-item" key={i}>
                <span className={`alert-icon ${a.tone}`}><AlertTriangle size={15} /></span>
                <div>
                  <b>{a.title}</b>
                  {a.sub && <small>{a.sub}</small>}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      <section className="grid grid-main">
        {ws.tables.map((t) => (
          <article className="card" key={t.title}>
            <header className="card-head">
              <div>
                <h2>{t.title}</h2>
              </div>
              {t.href && <Link className="head-link" href={t.href}>{t.headLink ?? "Ouvrir →"}</Link>}
            </header>
            <div className="table-wrap" style={{ marginTop: 8 }}>
              <table className="tbl">
                <thead><tr>{t.columns.map((c) => <th key={c}>{c}</th>)}</tr></thead>
                <tbody>
                  {t.rows.map((row, i) => (
                    <tr key={i}>
                      {row.map((cell, j) => (
                        <td key={j} className={j === 0 ? "cell-strong" : j === row.length - 1 ? "num" : "cell-muted"} style={{ fontSize: j > 0 && j < row.length - 1 ? 12 : undefined }}>
                          <CellView cell={cell} />
                        </td>
                      ))}
                    </tr>
                  ))}
                  {t.rows.length === 0 && (
                    <tr><td colSpan={t.columns.length} style={{ textAlign: "center", padding: 24, color: "var(--muted)" }}>{t.empty ?? "Aucune donnée."}</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </article>
        ))}
      </section>

      {ws.links.length > 0 && (
        <section style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
          {ws.links.map((l) => (
            <Link key={l.href + l.label} href={l.href} className="btn btn-secondary btn-sm">
              {l.label} <ArrowRight size={13} />
            </Link>
          ))}
        </section>
      )}
    </div>
  );
}
