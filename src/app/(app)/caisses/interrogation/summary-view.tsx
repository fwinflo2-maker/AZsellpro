import { Stat, StatRow } from "@/components/window";
import type { CashSummary } from "./summary";

export function SummaryView({ summary, meta }: { summary: CashSummary; meta: string }) {
  return (
    <div className="rpt-main">
      {meta && <p className="print-only rpt-print-meta">{meta}</p>}
      {summary.kpis.length > 0 && <StatRow>
        {summary.kpis.map((k) => <Stat key={k.label} label={k.label} value={k.value} hint={k.sub} />)}
      </StatRow>}
      {summary.sections.map((section) => (
        <section key={section.title} className="card rpt-sheet">
          <header className="card-head"><div><h2>{section.title}</h2>{section.subtitle && <p>{section.subtitle}</p>}</div></header>
          <div className="table-wrap">
            <table className="tbl tbl-compact rpt-table">
              <thead><tr>{section.headers.map((h, i) => <th key={h} className={section.numericCols.includes(i) ? "num" : undefined}>{h}</th>)}</tr></thead>
              <tbody>
                {section.rows.map((row, r) => (
                  <tr key={r}>{row.map((v, i) => <td key={i} className={section.numericCols.includes(i) ? "num" : undefined}>{v}</td>)}</tr>
                ))}
                {section.rows.length === 0 && <tr><td colSpan={section.headers.length} style={{ textAlign: "center", padding: 24, color: "var(--muted)" }}>Aucune donnée sur la période.</td></tr>}
                {section.total && section.rows.length > 0 && (
                  <tr className="cell-strong">
                    {section.total.map((v, i) => (
                      <td key={i} className={`${section.numericCols.includes(i) ? "num" : ""}${/solde/i.test(section.total![0] + section.headers[i]) && i > 0 ? " solde-total" : ""}`}>{v}</td>
                    ))}
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      ))}
    </div>
  );
}
