import { connection } from "next/server";
import { redirect } from "next/navigation";
import { getSessionContext, scopeAgencyIds } from "@/lib/session";
import { canAccessDirection, listAlertRules, evaluateDirectionAlerts, isAgencyDirector } from "@/lib/direction";
import { DirectionTabs } from "../direction-tabs";
import { AlertesClient } from "./alertes-client";

export const instant = false;

export default async function DirectionAlertesPage() {
  await connection();
  const ctx = await getSessionContext();
  if (!ctx) redirect("/connexion");
  if (!canAccessDirection(ctx)) redirect("/dashboard");

  const agencyIds = scopeAgencyIds(ctx);
  const [rules, alerts] = await Promise.all([
    listAlertRules(ctx.companyId!),
    evaluateDirectionAlerts(ctx.companyId!, agencyIds),
  ]);

  return (
    <div className="page-stack" style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <DirectionTabs showTeam={isAgencyDirector(ctx)} />
      <header className="page-head">
        <div>
          <span className="eyebrow">Direction générale · alertes</span>
          <h1>Règles d&apos;alerte</h1>
          <p>Seuils de trésorerie, écarts de caisse, ruptures et factures en retard — évalués en temps réel sur les données.</p>
        </div>
        <span className={`pill ${alerts.length ? "red" : "green"}`}><i />{alerts.length} alerte(s) active(s)</span>
      </header>

      {alerts.length > 0 && (
        <section className="card">
          <header className="card-head"><div><h2>Alertes déclenchées</h2><p>Sur le périmètre autorisé, à l&apos;instant présent.</p></div></header>
          <div className="card-body" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {alerts.map((a, i) => (
              <div key={i} style={{ display: "flex", gap: 12, alignItems: "flex-start" }}>
                <span className={`pill ${a.severity === "CRITICAL" ? "red" : a.severity === "WARNING" ? "amber" : "blue"}`}><i />{a.severity}</span>
                <div>
                  <div className="cell-strong" style={{ fontSize: 13 }}>{a.label}</div>
                  <div className="cell-muted" style={{ fontSize: 12.5 }}>{a.message}</div>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      <AlertesClient rules={rules} canEdit={ctx.can("reports", "edit")} />
    </div>
  );
}
