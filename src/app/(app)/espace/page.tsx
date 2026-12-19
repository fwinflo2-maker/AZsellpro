import { connection } from "next/server";
import { redirect } from "next/navigation";
import { getSessionContext } from "@/lib/session";
import { canAccessDirection } from "@/lib/direction";
import { WelcomeBanner } from "@/components/welcome-banner";
import { classicKpis, classicTiles, getHomeLayout, orderTiles } from "@/lib/classic-home";
import { HomeTiles } from "./home-tiles";

export const instant = false;

/**
 * Accueil « classique » : colonne d'indicateurs à gauche, grille de tuiles
 * à droite (gestion | trésorerie & comptabilité). Tuiles et indicateurs sont
 * filtrés côté serveur selon les droits effectifs de l'utilisateur pour
 * l'agence active (src/lib/classic-home.ts).
 */
export default async function EspacePage() {
  await connection();
  const ctx = await getSessionContext();
  if (!ctx) redirect("/connexion");
  if (!ctx.companyId) redirect("/connexion");

  const [kpis, layout] = await Promise.all([
    classicKpis(ctx),
    ctx.dbUser ? getHomeLayout(ctx.companyId, ctx.dbUser.id) : Promise.resolve({ order: [], hidden: [] }),
  ]);
  // Tuiles filtrées par droits PUIS ordonnées selon la disposition de l'utilisateur.
  const tiles = classicTiles(ctx);
  const columns = [
    { key: "ops" as const, title: "Gestion commerciale & stocks", tiles: orderTiles(tiles.ops, layout.order) },
    { key: "fin" as const, title: "Trésorerie & comptabilité", tiles: orderTiles(tiles.fin, layout.order) },
  ].filter((c) => c.tiles.length > 0);

  const showWelcome = canAccessDirection(ctx) || ctx.can("administration", "view");

  return (
    <>
    {showWelcome && <div style={{ padding: "8px 8px 0", maxWidth: "none", margin: 0 }}><WelcomeBanner ctx={ctx} /></div>}
    <div className="cl-home">
      {kpis.length > 0 && (
      <aside className="cl-kpis" aria-label="Indicateurs du jour">
        {kpis.map((block, i) => (
          <div key={i} className={`cl-kpi-block ${block.tone}`}>
            {block.rows.map((r) => (
              <div key={r.label}>
                <small>{r.label}</small>
                <b>{r.value}</b>
              </div>
            ))}
          </div>
        ))}
      </aside>
      )}

      <HomeTiles columns={columns} hidden={layout.hidden} customized={layout.order.length > 0 || layout.hidden.length > 0} />
    </div>
    </>
  );
}
