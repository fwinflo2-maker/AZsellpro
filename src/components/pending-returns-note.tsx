// Ce qui reste à rendre (clients) ou à recevoir (fournisseurs) sur les retours :
// rappelé sous le brouillard de caisse, qui ne porte que l'argent déjà mouvementé.

import Link from "next/link";
import { listPendingRefunds } from "@/lib/counter-refunds";
import { listSupplierRefunds } from "@/lib/purchases";
import { amount } from "@/lib/format";

export async function PendingReturnsNote({ companyId, agencyIds }: { companyId: string; agencyIds: string[] }) {
  const [customers, suppliers] = await Promise.all([listPendingRefunds(companyId, agencyIds), listSupplierRefunds(companyId, agencyIds)]);
  const rows = [
    ...customers.map((r) => ({ id: r.id, ref: r.reference, who: r.buyer, side: "À rendre au client", value: r.amount, done: r.refunded, href: "/ventes/avoirs" })),
    ...suppliers.map((r) => ({ id: r.reference, ref: r.reference, who: r.supplier, side: "À recevoir du fournisseur", value: r.amount, done: r.refunded, href: "/achats/retours" })),
  ];
  if (!rows.length) return null;
  return (
    <section className="card no-print" style={{ marginTop: 14 }}>
      <header className="card-head"><div><h2>Retours : reste à régler</h2><p>Chaque somme passe au brouillard dès son règlement.</p></div></header>
      <div className="table-wrap">
        <table className="tbl">
          <thead><tr><th>Retour</th><th>Tiers</th><th>Sens</th><th className="num">Déjà réglé</th><th className="num">Reste</th><th /></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td className="cell-strong num">{r.ref}</td>
                <td>{r.who}</td>
                <td className="cell-muted">{r.side}</td>
                <td className="num">{amount(r.done)}</td>
                <td className="num cell-strong">{amount(r.value)}</td>
                <td style={{ textAlign: "right" }}><Link href={r.href} className="btn btn-secondary btn-sm">Régler</Link></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
