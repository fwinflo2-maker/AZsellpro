// Retours fournisseurs enregistrés, avec aperçu / impression du bon de retour.
import { PdfPreviewButton } from "@/components/pdf-preview-button";
import { prisma } from "@/lib/prisma";
import { dateFr } from "@/lib/format";
import { scopeAgencyIds, type SessionContext } from "@/lib/session";

export async function PurchaseReturnHistory({ ctx }: { ctx: SessionContext }) {
  const moves = await prisma.stockMovement.findMany({
    where: { companyId: ctx.companyId!, agencyId: { in: scopeAgencyIds(ctx) }, reason: "purchase_return" },
    include: { item: { select: { name: true } } },
    orderBy: { createdAt: "desc" },
    take: 200,
  });
  const groups = new Map<string, { id: string; date: Date; ref: string; items: string[] }>();
  for (const m of moves) {
    const ref = (m.reference ?? "").split(" · ")[0] || m.id;
    const g = groups.get(ref) ?? { id: m.id, date: m.createdAt, ref, items: [] };
    g.items.push(m.item.name);
    groups.set(ref, g);
  }
  const rows = [...groups.values()].slice(0, 40);
  return (
    <section className="card">
      <header className="card-head"><div><h2>Retours enregistrés</h2><p>Aperçu et impression du bon de retour.</p></div></header>
      <div className="table-wrap">
        <table className="tbl">
          <thead><tr><th>Date</th><th>Retour</th><th>Articles</th><th>Bon</th></tr></thead>
          <tbody>
            {rows.map((g) => (
              <tr key={g.ref}>
                <td className="cell-muted">{dateFr(g.date.toISOString())}</td>
                <td className="cell-strong num">{g.ref}</td>
                <td className="cell-muted" style={{ fontSize: 12 }}>{g.items.join(", ")}</td>
                <td><PdfPreviewButton url={`/api/stock/mouvements/${g.id}/pdf`} title={`Bon de retour ${g.ref}`} label="Aperçu" className="btn btn-secondary btn-sm" /></td>
              </tr>
            ))}
            {rows.length === 0 && <tr><td colSpan={4} style={{ textAlign: "center", padding: 24, color: "var(--muted)" }}>Aucun retour enregistré.</td></tr>}
          </tbody>
        </table>
      </div>
    </section>
  );
}
