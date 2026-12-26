import { connection } from "next/server";
import { redirect } from "next/navigation";
import Link from "next/link";
import type { Prisma } from "@prisma/client";
import { getSessionContext, scopeAgencyIds } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { amount } from "@/lib/format";
import { classicSearchModes, type SearchMode } from "@/lib/classic-home";

export const instant = false;

const MODE_LABEL: Record<SearchMode, string> = { stock: "Stock", prix: "Prix", historique: "Historique" };
const REASON_LABEL: Record<string, string> = {
  sale: "Vente", purchase: "Achat", transfer: "Transfert", inventory: "Inventaire",
  adjustment: "Ajustement", return: "Retour", initial: "Stock initial",
};

/**
 * Recherche rapide du bandeau (Stock / Prix / Historique). Chaque mode est
 * filtré selon les droits (classicSearchModes) et borné au périmètre
 * d'agences de l'utilisateur. Les prix d'achat ne sont affichés qu'avec le
 * droit spécial VOIR_PRIX_ACHAT.
 */
export default async function RecherchePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await connection();
  const ctx = await getSessionContext();
  if (!ctx?.companyId) redirect("/connexion");

  const sp = await searchParams;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
  const allowed = classicSearchModes(ctx);
  const asked = one(sp.mode) as SearchMode;
  const mode: SearchMode | undefined = allowed.includes(asked) ? asked : allowed[0];
  if (!mode) redirect("/espace");
  const q = one(sp.q).trim().slice(0, 80);

  const companyId = ctx.companyId;
  const agencyIds = scopeAgencyIds(ctx);
  const seeCost = ctx.hasSpecial("VOIR_PRIX_ACHAT") || ctx.hasSpecial("VOIR_MARGES");

  const itemWhere: Prisma.ItemWhereInput = {
    companyId,
    isActive: true,
    ...(q ? { OR: [{ name: { contains: q } }, { sku: { contains: q } }, { barcode: { contains: q } }] } : {}),
  };

  const agencies = await prisma.agency.findMany({ where: { id: { in: agencyIds } }, select: { id: true, code: true }, orderBy: { code: "asc" } });

  let body: React.ReactNode;

  if (mode === "historique") {
    const movements = await prisma.stockMovement.findMany({
      where: {
        companyId,
        agencyId: { in: agencyIds },
        ...(q ? { OR: [{ reference: { contains: q } }, { item: { OR: [{ name: { contains: q } }, { sku: { contains: q } }, { barcode: { contains: q } }] } }] } : {}),
      },
      orderBy: { createdAt: "desc" },
      take: 150,
      select: { id: true, agencyId: true, direction: true, quantity: true, reason: true, reference: true, createdAt: true, item: { select: { sku: true, name: true } } },
    });
    const code = new Map(agencies.map((a) => [a.id, a.code]));
    body = (
      <table className="tbl">
        <thead><tr><th>Date</th><th>Agence</th><th>Article</th><th>Opération</th><th>Référence</th><th className="num">Entrée</th><th className="num">Sortie</th></tr></thead>
        <tbody>
          {movements.map((m) => (
            <tr key={m.id}>
              <td className="cell-muted">{m.createdAt.toLocaleString("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" })}</td>
              <td>{code.get(m.agencyId) ?? "—"}</td>
              <td><span className="cell-strong">{m.item.name}</span> <span className="cell-muted">{m.item.sku}</span></td>
              <td>{REASON_LABEL[m.reason ?? ""] ?? m.reason ?? "—"}</td>
              <td>{m.reference ?? "—"}</td>
              <td className="num" style={{ color: "var(--green)" }}>{m.direction === "IN" ? Number(m.quantity).toLocaleString("fr-FR") : ""}</td>
              <td className="num" style={{ color: "var(--red)" }}>{m.direction === "OUT" ? Number(m.quantity).toLocaleString("fr-FR") : ""}</td>
            </tr>
          ))}
          {movements.length === 0 && <tr><td colSpan={7} style={{ textAlign: "center", padding: 28, color: "var(--muted)" }}>Aucun mouvement trouvé.</td></tr>}
        </tbody>
      </table>
    );
  } else {
    const items = await prisma.item.findMany({
      where: itemWhere,
      orderBy: { name: "asc" },
      take: 200,
      select: {
        id: true, sku: true, barcode: true, name: true, salePrice: true, purchasePrice: true, minStock: true, type: true,
        category: { select: { name: true } },
        stockLevels: mode === "stock" ? { where: { agencyId: { in: agencyIds } }, select: { agencyId: true, quantity: true } } : false,
      },
    });

    if (mode === "stock") {
      body = (
        <table className="tbl">
          <thead>
            <tr>
              <th>Référence</th><th>Article</th>
              {agencies.map((a) => <th key={a.id} className="num">{a.code}</th>)}
              <th className="num">Total</th>
            </tr>
          </thead>
          <tbody>
            {items.map((it) => {
              const byAgency = new Map((it.stockLevels ?? []).map((l) => [l.agencyId, Number(l.quantity)]));
              const total = [...byAgency.values()].reduce((s, v) => s + v, 0);
              const service = it.type === "SERVICE";
              const low = !service && total <= Number(it.minStock);
              return (
                <tr key={it.id}>
                  <td className="cell-muted">{it.sku}</td>
                  <td><span className="cell-strong">{it.name}</span>{it.category && <span className="cell-muted"> · {it.category.name}</span>}</td>
                  {agencies.map((a) => <td key={a.id} className="num">{(byAgency.get(a.id) ?? 0).toLocaleString("fr-FR")}</td>)}
                  <td className="num" style={{ fontWeight: 700, color: low ? "var(--red)" : undefined }}>{service ? "Service" : total.toLocaleString("fr-FR")}</td>
                </tr>
              );
            })}
            {items.length === 0 && <tr><td colSpan={agencies.length + 3} style={{ textAlign: "center", padding: 28, color: "var(--muted)" }}>Aucun article trouvé.</td></tr>}
          </tbody>
        </table>
      );
    } else {
      body = (
        <table className="tbl">
          <thead><tr><th>Référence</th><th>Code-barres</th><th>Article</th><th>Catégorie</th>{seeCost && <th className="num">Prix d&apos;achat</th>}<th className="num">Prix de vente</th></tr></thead>
          <tbody>
            {items.map((it) => (
              <tr key={it.id}>
                <td className="cell-muted">{it.sku}</td>
                <td className="cell-muted">{it.barcode ?? "—"}</td>
                <td className="cell-strong">{it.name}</td>
                <td>{it.category?.name ?? "—"}</td>
                {seeCost && <td className="num">{amount(Number(it.purchasePrice))}</td>}
                <td className="num" style={{ fontWeight: 700 }}>{amount(Number(it.salePrice))}</td>
              </tr>
            ))}
            {items.length === 0 && <tr><td colSpan={seeCost ? 6 : 5} style={{ textAlign: "center", padding: 28, color: "var(--muted)" }}>Aucun article trouvé.</td></tr>}
          </tbody>
        </table>
      );
    }
  }

  return (
    <div className="page-stack">
      <section className="card">
        <header className="card-head">
          <div>
            <h2>Recherche · {MODE_LABEL[mode]}</h2>
            <p>{q ? <>Résultats pour « <b>{q}</b> »</> : "Tous les articles"} — périmètre : {ctx.agency ? ctx.agency.name : "toutes vos agences"}.</p>
          </div>
          <div style={{ display: "flex", gap: 6 }}>
            {allowed.map((m) => (
              <Link key={m} href={`/recherche?mode=${m}${q ? `&q=${encodeURIComponent(q)}` : ""}`} className={`btn btn-sm ${m === mode ? "btn-primary" : "btn-secondary"}`}>
                {MODE_LABEL[m]}
              </Link>
            ))}
          </div>
        </header>
        <div className="table-wrap" style={{ marginTop: 8 }}>{body}</div>
      </section>
    </div>
  );
}
