import Link from "next/link";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Bot } from "lucide-react";
import { getSessionContext } from "@/lib/session";
import { listToReview } from "@/lib/assistant-log";
import { Window, Stat } from "@/components/window";
import { dateFr } from "@/lib/format";
import { resolveQuestionAction } from "./actions";

export const instant = false;

export default async function AziQuestionsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await connection();
  const ctx = await getSessionContext();
  if (!ctx) redirect("/connexion");
  if (!ctx.can("administration", "view") || !ctx.companyId) redirect("/espace");
  const sp = await searchParams;
  const resolved = sp.traitees === "1";
  const data = await listToReview(ctx.companyId, { resolved });
  const rate = data.total ? Math.round((data.unknown / data.total) * 100) : 0;
  return (
    <Window domain="general" eyebrow="Administration" title="Questions d'Azi" icon={Bot}
      subtitle="Questions que l'assistant n'a pas comprises ou jugées inutiles (90 derniers jours). Servent à enrichir ses réponses.">
      <div className="win-stats" style={{ display: "flex", gap: 12, flexWrap: "wrap", marginBottom: 12 }}>
        <Stat label="Questions posées" value={String(data.total)} />
        <Stat label="Non comprises" value={`${data.unknown} (${rate} %)`} />
        <Stat label="Avis « utile »" value={String(data.positive)} />
        <Stat label="Avis « pas utile »" value={String(data.negative)} />
      </div>
      <section className="card">
        <header className="card-head">
          <div><h2>{resolved ? "Questions traitées" : "À traiter"}</h2><p>Regroupées par question identique, les plus fréquentes d&apos;abord.</p></div>
          <Link className="btn" href={resolved ? "/administration/azi" : "/administration/azi?traitees=1"}>{resolved ? "Voir à traiter" : "Voir traitées"}</Link>
        </header>
        <div className="table-wrap">
          <table className="tbl">
            <thead><tr><th>Question</th><th>Motif</th><th className="num">Fois</th><th>Dernière</th><th /></tr></thead>
            <tbody>
              {data.rows.map((r) => (
                <tr key={r.id}>
                  <td>{r.question}{r.path ? <div className="cell-muted" style={{ fontSize: 11 }}>depuis {r.path}</div> : null}</td>
                  <td>{r.unknown ? "Non comprise" : "Jugée inutile"}</td>
                  <td className="num">{r.count}</td>
                  <td className="cell-muted">{dateFr(r.createdAt)}</td>
                  <td>
                    <form action={resolveQuestionAction}>
                      <input type="hidden" name="question" value={r.question} />
                      <input type="hidden" name="resolved" value={resolved ? "0" : "1"} />
                      <button className="btn" type="submit">{resolved ? "Rouvrir" : "Marquer traitée"}</button>
                    </form>
                  </td>
                </tr>
              ))}
              {data.rows.length === 0 && <tr><td colSpan={5} style={{ textAlign: "center", padding: 24, color: "var(--muted)" }}>Rien à signaler.</td></tr>}
            </tbody>
          </table>
        </div>
      </section>
    </Window>
  );
}
