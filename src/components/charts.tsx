import type { SeriesPoint } from "@/lib/demo-data";

const W = 720;
const H = 260;
const PAD = { top: 16, right: 8, bottom: 30, left: 46 };

function pathFrom(points: { x: number; y: number }[], close = false) {
  if (!points.length) return "";
  const d = points.map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
  return close ? `${d} L${points[points.length - 1].x.toFixed(1)},${H - PAD.bottom} L${points[0].x.toFixed(1)},${H - PAD.bottom} Z` : d;
}

export function SalesChart({ data, height = H }: { data: SeriesPoint[]; height?: number }) {
  const max = Math.max(...data.map((d) => Math.max(d.ventes, d.achats))) * 1.15;
  const iw = W - PAD.left - PAD.right;
  const ih = height - PAD.top - PAD.bottom;
  const xs = data.map((_, i) => PAD.left + (i / (data.length - 1)) * iw);
  const y = (v: number) => PAD.top + ih - (v / max) * ih;

  const ventes = data.map((d, i) => ({ x: xs[i], y: y(d.ventes) }));
  const achats = data.map((d, i) => ({ x: xs[i], y: y(d.achats) }));
  const gridValues = [0, 0.25, 0.5, 0.75, 1].map((t) => max * t);

  return (
    <svg className="chart-svg" viewBox={`0 0 ${W} ${height}`} role="img" aria-label="Ventes et achats">
      <defs>
        <linearGradient id="gVentes" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#4f46e5" stopOpacity="0.22" />
          <stop offset="100%" stopColor="#4f46e5" stopOpacity="0" />
        </linearGradient>
        <linearGradient id="gAchats" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#0e9384" stopOpacity="0.16" />
          <stop offset="100%" stopColor="#0e9384" stopOpacity="0" />
        </linearGradient>
      </defs>

      {gridValues.map((v, i) => (
        <g key={i}>
          <line x1={PAD.left} x2={W - PAD.right} y1={y(v)} y2={y(v)} stroke="#eef1f6" strokeDasharray="3 5" />
          <text x={PAD.left - 8} y={y(v) + 3} textAnchor="end" fontSize="9" fill="#a3adbf" fontFamily="inherit">
            {v >= 1000 ? `${Math.round(v)}` : v.toFixed(0)}
          </text>
        </g>
      ))}

      <path d={pathFrom(achats, true)} fill="url(#gAchats)" />
      <path d={pathFrom(ventes, true)} fill="url(#gVentes)" />
      <path d={pathFrom(achats)} fill="none" stroke="#0e9384" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" opacity="0.85" />
      <path d={pathFrom(ventes)} fill="none" stroke="#4f46e5" strokeWidth="2.4" strokeLinejoin="round" strokeLinecap="round" />

      {ventes.map((p, i) => <circle key={`v${i}`} cx={p.x} cy={p.y} r="3" fill="#fff" stroke="#4f46e5" strokeWidth="2" />)}
      {achats.map((p, i) => <circle key={`a${i}`} cx={p.x} cy={p.y} r="2.4" fill="#fff" stroke="#0e9384" strokeWidth="2" opacity="0.9" />)}

      {data.map((d, i) => (
        <text key={d.label} x={xs[i]} y={height - 10} textAnchor="middle" fontSize="10" fill="#7a879c" fontFamily="inherit">
          {d.label}
        </text>
      ))}
    </svg>
  );
}

export function Sparkline({ values, color = "#4f46e5", width = 90, height = 30 }: { values: number[]; color?: string; width?: number; height?: number }) {
  const max = Math.max(...values);
  const min = Math.min(...values);
  const range = max - min || 1;
  const pts = values.map((v, i) => ({
    x: (i / (values.length - 1)) * width,
    y: height - 3 - ((v - min) / range) * (height - 8),
  }));
  const d = pts.map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
  const area = `${d} L${width},${height} L0,${height} Z`;
  const gid = `spark-${color.replace("#", "")}`;
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden>
      <defs>
        <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.25" />
          <stop offset="100%" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={area} fill={`url(#${gid})`} />
      <path d={d} fill="none" stroke={color} strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={pts[pts.length - 1].x} cy={pts[pts.length - 1].y} r="2.6" fill={color} stroke="#fff" strokeWidth="1.4" />
    </svg>
  );
}

const DONUT_COLORS = ["#4f46e5", "#0e9384", "#6d4fc2", "#f59f00", "#e5484d", "#64748b"];

export function DonutChart({ data, size = 180 }: { data: { label: string; value: number; share: number }[]; size?: number }) {
  const total = data.reduce((s, d) => s + d.value, 0);
  const R = 62;
  const C = 2 * Math.PI * R;
  let offset = 0;
  const cx = size / 2;
  const cy = size / 2;
  return (
    <svg viewBox={`0 0 ${size} ${size}`} style={{ width: size, height: size }} role="img" aria-label="Répartition">
      <circle cx={cx} cy={cy} r={R} fill="none" stroke="#eef1f6" strokeWidth="20" />
      {total > 0 && data.map((d, i) => {
        const frac = d.value / total;
        const dash = frac * C;
        const el = (
          <circle
            key={d.label}
            cx={cx} cy={cy} r={R} fill="none"
            stroke={DONUT_COLORS[i % DONUT_COLORS.length]}
            strokeWidth="20"
            strokeDasharray={`${Math.max(0, dash - 2)} ${C - dash + 2}`}
            strokeDashoffset={-offset}
            transform={`rotate(-90 ${cx} ${cy})`}
          />
        );
        offset += dash;
        return el;
      })}
      <text x={cx} y={cy - 4} textAnchor="middle" fontSize="15" fontWeight="700" fill="#0f1b33" fontFamily="inherit">
        {total >= 1_000_000 ? `${(total / 1_000_000).toFixed(1)}M` : total.toLocaleString("fr-FR")}
      </text>
      <text x={cx} y={cy + 14} textAnchor="middle" fontSize="9.5" fill="#7a879c" fontFamily="inherit">FCFA</text>
    </svg>
  );
}

export function ShareBars({ rows, format = (v: number) => `${v}%` }: { rows: { name: string; value: number; tone?: string }[]; format?: (v: number) => string }) {
  const tones: Record<string, string> = {
    blue: "linear-gradient(90deg,#6d64f0,#a5b0fb)",
    teal: "linear-gradient(90deg,#0e8f80,#4cc7b8)",
    violet: "linear-gradient(90deg,#6d4fc2,#a98ae0)",
    amber: "linear-gradient(90deg,#c07a12,#f0b95e)",
  };
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 13 }}>
      {rows.map((r) => (
        <div key={r.name}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: 6 }}>
            <b style={{ color: "var(--ink-2)", fontSize: 12.5, fontWeight: 640 }}>{r.name}</b>
            <span className="num" style={{ color: "var(--ink)", fontSize: 12.5, fontWeight: 750 }}>{format(r.value)}</span>
          </div>
          <div className="meter">
            <i style={{ width: `${r.value}%`, background: tones[r.tone ?? "blue"] }} />
          </div>
        </div>
      ))}
    </div>
  );
}
