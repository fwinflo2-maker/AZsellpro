// Règlements enregistrés, modifiables par l'administrateur (clic sur la ligne).
import { EditRow } from "@/components/record-editor";
import { prisma } from "@/lib/prisma";
import { amount } from "@/lib/format";
import { scopeAgencyIds, type SessionContext } from "@/lib/session";

const METHOD: Record<string, string> = { cash: "Espèces", bank: "Virement", mobile_money: "Mobile Money", check: "Chèque" };

export async function PaymentHistory({ ctx, kind }: { ctx: SessionContext; kind: "customerPayment" | "supplierPayment" }) {
  const where = { companyId: ctx.companyId!, agencyId: { in: scopeAgencyIds(ctx) }, amount: { gt: 0 } };
  const rows = kind === "customerPayment"
    ? (await prisma.customerPayment.findMany({ where, orderBy: { paidAt: "desc" }, take: 150, include: { customer: true, document: true } }))
        .map((p) => ({ ...p, party: p.customer.name, piece: p.document?.reference ?? "—" }))
    : (await prisma.supplierPayment.findMany({ where, orderBy: { paidAt: "desc" }, take: 150, include: { supplier: true, invoice: true } }))
        .map((p) => ({ ...p, party: p.supplier.name, piece: p.invoice?.reference ?? "—" }));
  return (
    <section className="card">
      <header className="card-head"><div><h2>Règlements enregistrés</h2><p>Cliquer sur une ligne pour la modifier, date comprise (administrateur).</p></div></header>
      <div className="table-wrap">
        <table className="tbl">
          <thead><tr><th>Date</th><th>{kind === "customerPayment" ? "Client" : "Fournisseur"}</th><th>Facture</th><th>Mode</th><th className="num">Montant</th></tr></thead>
          <tbody>
            {rows.map((p) => (
              <EditRow key={p.id} kind={kind} id={p.id}>
                <td className="cell-muted">{p.paidAt.toISOString().slice(0, 10)}</td>
                <td className="cell-strong">{p.party}</td>
                <td className="num">{p.piece}</td>
                <td>{METHOD[p.method] ?? p.method}</td>
                <td className="num cell-strong">{amount(Number(p.amount))}</td>
              </EditRow>
            ))}
            {rows.length === 0 && <tr><td colSpan={5} style={{ textAlign: "center", padding: 24, color: "var(--muted)" }}>Aucun règlement.</td></tr>}
          </tbody>
        </table>
      </div>
    </section>
  );
}
