/**
 * Graphiques SVG du journal de gestion (rendu serveur, aucune bibliothèque).
 * Couleurs alignées sur le rapport PDF (`lib/pdf/report-pdf.ts`).
 */
export const CHART_COLORS = ["#1565D8", "#0E9384", "#F59E0B", "#7C3AED", "#EF4444", "#0891B2", "#DB2777", "#65A30D", "#64748B"];

export function compact(v: number): string {
  const a = Math.abs(v);
  if (a >= 1e9) return `${(v / 1e9).toLocaleString("fr-FR", { maximumFractionDigits: 1 })} Md`;
  if (a >= 1e6) return `${(v / 1e6).toLocaleString("fr-FR", { maximumFractionDigits: 1 })} M`;
  if (a >= 1e3) return `${(v / 1e3).toLocaleString("fr-FR", { maximumFractionDigits: 0 })} k`;
  return Math.round(v).toLocaleString("fr-FR");
}
const full = (v: number) => `${Math.round(v).toLocaleString("fr-FR")} FCFA`;

type Series = { name: string; color: string; values: number[] };

function Legend({ items }: { items: { name: string; color: string; line?: boolean }[] }) {
  return (
    <div className="stc-legend">
      {items.map((it) => <span key={it.name}><i className={it.line ? "line" : ""} style={{ background: it.color }} />{it.name}</span>)}
    </div>
  );
}

/** Colonnes groupées + courbe optionnelle (ex. solde mensuel). */
export function ColumnsChart({ id, labels, series, line, height = 240 }: { id: string; labels: string[]; series: Series[]; line?: Series; height?: number }) {
  const W = 760, PL = 52, PR = 10, PT = 12, PB = 28;
  const iw = W - PL - PR, ih = height - PT - PB;
  const all = [...series.flatMap((s) => s.values), ...(line?.values ?? [])];
  const maxV = Math.max(1, ...all) * 1.08;
  const minV = Math.min(0, ...all) * 1.08;
  const range = maxV - minV || 1;
  const y = (v: number) => PT + ih - ((v - minV) / range) * ih;
  const n = Math.max(1, labels.length);
  const slot = iw / n, groupW = slot * 0.72, barW = groupW / Math.max(1, series.length);
  return (
    <figure className="stc">
      <Legend items={[...series, ...(line ? [{ ...line, line: true }] : [])]} />
      <svg viewBox={`0 0 ${W} ${height}`} role="img" aria-label="Histogramme">
        <defs>
          {series.map((s, k) => (
            <linearGradient key={k} id={`${id}-g${k}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={s.color} /><stop offset="100%" stopColor={s.color} stopOpacity="0.55" />
            </linearGradient>
          ))}
        </defs>
        {[0, 1, 2, 3, 4].map((i) => {
          const v = minV + (range * i) / 4;
          return (
            <g key={i}>
              <line x1={PL} x2={W - PR} y1={y(v)} y2={y(v)} stroke="#dbe5f1" strokeDasharray="3 4" />
              <text x={PL - 6} y={y(v) + 3} textAnchor="end" fontSize="10" fill="#7a879c">{compact(v)}</text>
            </g>
          );
        })}
        {minV < 0 && <line x1={PL} x2={W - PR} y1={y(0)} y2={y(0)} stroke="#94a3b8" />}
        {labels.map((lab, i) => {
          const gx = PL + i * slot + (slot - groupW) / 2;
          return (
            <g key={lab + i}>
              {series.map((s, k) => {
                const v = s.values[i] ?? 0;
                const top = Math.min(y(0), y(v));
                const h = Math.abs(y(0) - y(v));
                return (
                  <rect key={k} x={gx + k * barW + 0.8} y={top} width={Math.max(1, barW - 1.6)} height={Math.max(0, h)} rx={Math.min(3, barW / 3)} fill={`url(#${id}-g${k})`}>
                    <title>{`${lab} · ${s.name} : ${full(v)}`}</title>
                  </rect>
                );
              })}
              <text x={PL + i * slot + slot / 2} y={height - 9} textAnchor="middle" fontSize={n > 14 ? 8.5 : 10} fill="#7a879c">{lab}</text>
            </g>
          );
        })}
        {line && (
          <>
            <path d={line.values.map((v, i) => `${i ? "L" : "M"}${(PL + i * slot + slot / 2).toFixed(1)},${y(v).toFixed(1)}`).join(" ")} fill="none" stroke={line.color} strokeWidth="2.2" strokeLinejoin="round" />
            {line.values.map((v, i) => (
              <circle key={i} cx={PL + i * slot + slot / 2} cy={y(v)} r="3.2" fill="#fff" stroke={line.color} strokeWidth="2"><title>{`${labels[i]} · ${line.name} : ${full(v)}`}</title></circle>
            ))}
          </>
        )}
      </svg>
    </figure>
  );
}

/** Courbe en aire (ventes journalières) ; la meilleure valeur est mise en évidence. */
export function AreaChart({ id, points, color = "#1565D8", height = 200 }: { id: string; points: { label: string; value: number }[]; color?: string; height?: number }) {
  if (points.length === 0) return <p className="st-empty">Aucune donnée sur la période.</p>;
  const W = 760, PL = 52, PR = 14, PT = 14, PB = 26;
  const iw = W - PL - PR, ih = height - PT - PB;
  const maxV = Math.max(1, ...points.map((p) => p.value)) * 1.1;
  const y = (v: number) => PT + ih - (v / maxV) * ih;
  const n = points.length;
  const x = (i: number) => (n === 1 ? PL + iw / 2 : PL + (i / (n - 1)) * iw);
  const line = points.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.value).toFixed(1)}`).join(" ");
  const best = points.reduce((b, p, i) => (p.value > points[b].value ? i : b), 0);
  const step = Math.max(1, Math.ceil(n / 12));
  return (
    <figure className="stc">
      <svg viewBox={`0 0 ${W} ${height}`} role="img" aria-label="Courbe">
        <defs>
          <linearGradient id={`${id}-a`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity="0.38" /><stop offset="100%" stopColor={color} stopOpacity="0.02" />
          </linearGradient>
        </defs>
        {[0, 1, 2, 3, 4].map((i) => {
          const v = (maxV * i) / 4;
          return (
            <g key={i}>
              <line x1={PL} x2={W - PR} y1={y(v)} y2={y(v)} stroke="#dbe5f1" strokeDasharray="3 4" />
              <text x={PL - 6} y={y(v) + 3} textAnchor="end" fontSize="10" fill="#7a879c">{compact(v)}</text>
            </g>
          );
        })}
        <path d={`${line} L${x(n - 1).toFixed(1)},${y(0)} L${x(0).toFixed(1)},${y(0)} Z`} fill={`url(#${id}-a)`} />
        <path d={line} fill="none" stroke={color} strokeWidth="2.4" strokeLinejoin="round" strokeLinecap="round" />
        {points.map((p, i) => (
          <circle key={i} cx={x(i)} cy={y(p.value)} r={i === best ? 5 : 2.6} fill={i === best ? "#F59E0B" : "#fff"} stroke={i === best ? "#B45309" : color} strokeWidth="1.8">
            <title>{`${p.label} : ${full(p.value)}`}</title>
          </circle>
        ))}
        {points.map((p, i) => (i % step === 0 || i === n - 1) && (
          <text key={`l${i}`} x={x(i)} y={height - 8} textAnchor="middle" fontSize="9.5" fill="#7a879c">{p.label}</text>
        ))}
      </svg>
    </figure>
  );
}

/** Anneau de répartition avec légende (6 parts max + « Autres »). */
export function Donut({ title, rows, center, format = full }: { title: string; rows: { label: string; value: number }[]; center?: string; format?: (v: number) => string }) {
  const pos = rows.filter((r) => r.value > 0);
  const rest = pos.slice(6).reduce((a, r) => a + r.value, 0);
  const shown = rest > 0 ? [...pos.slice(0, 6), { label: "Autres", value: rest }] : pos;
  const total = shown.reduce((a, r) => a + r.value, 0);
  const R = 62, C = 2 * Math.PI * R;
  let off = 0;
  return (
    <figure className="stc stc-donut">
      <figcaption>{title}</figcaption>
      <div className="stc-donut-body">
        <svg viewBox="0 0 160 160" role="img" aria-label={title}>
          <circle cx="80" cy="80" r={R} fill="none" stroke="#eaf1fa" strokeWidth="24" />
          {total > 0 && shown.map((r, i) => {
            const dash = (r.value / total) * C;
            const el = (
              <circle key={r.label} cx="80" cy="80" r={R} fill="none" stroke={CHART_COLORS[i % CHART_COLORS.length]} strokeWidth="24"
                strokeDasharray={`${Math.max(0, dash - 1.5)} ${C - dash + 1.5}`} strokeDashoffset={-off} transform="rotate(-90 80 80)">
                <title>{`${r.label} : ${format(r.value)}`}</title>
              </circle>
            );
            off += dash;
            return el;
          })}
          <text x="80" y="78" textAnchor="middle" fontSize="15" fontWeight="800" fill="#0b2e59">{total > 0 ? compact(total) : "—"}</text>
          <text x="80" y="95" textAnchor="middle" fontSize="9.5" fill="#7a879c">{center ?? "FCFA"}</text>
        </svg>
        <ul>
          {shown.map((r, i) => (
            <li key={r.label}>
              <i style={{ background: CHART_COLORS[i % CHART_COLORS.length] }} />
              <span>{r.label}</span>
              <b className="num">{format(r.value)}</b>
              <em>{total > 0 ? `${((r.value / total) * 100).toLocaleString("fr-FR", { maximumFractionDigits: 1 })} %` : ""}</em>
            </li>
          ))}
          {shown.length === 0 && <li className="st-empty">Aucune donnée</li>}
        </ul>
      </div>
    </figure>
  );
}

/** Jauge semi-circulaire (taux en %). */
export function Gauge({ label, value, good = "high", sub }: { label: string; value: number | null; good?: "high" | "low"; sub?: string }) {
  const v = value == null ? 0 : Math.max(0, Math.min(100, value));
  const ok = good === "high" ? v >= 70 : v <= 70;
  const mid = good === "high" ? v >= 40 : v <= 90;
  const color = value == null ? "#cbd5e1" : ok ? "#059669" : mid ? "#F59E0B" : "#EF4444";
  const len = Math.PI * 70;
  return (
    <figure className="stc stc-gauge">
      <svg viewBox="0 0 180 104" role="img" aria-label={label}>
        <path d="M20 94 A70 70 0 0 1 160 94" fill="none" stroke="#eaf1fa" strokeWidth="16" strokeLinecap="round" />
        <path d="M20 94 A70 70 0 0 1 160 94" fill="none" stroke={color} strokeWidth="16" strokeLinecap="round" strokeDasharray={`${(v / 100) * len} ${len}`} />
        <text x="90" y="86" textAnchor="middle" fontSize="22" fontWeight="800" fill="#0b2e59">{value == null ? "—" : `${value.toLocaleString("fr-FR", { maximumFractionDigits: 1 })} %`}</text>
      </svg>
      <figcaption>{label}{sub && <small>{sub}</small>}</figcaption>
    </figure>
  );
}
