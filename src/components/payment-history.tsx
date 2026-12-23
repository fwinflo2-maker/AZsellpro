// Règlements enregistrés : aperçu / impression du reçu pour tous, modification
// (clic sur la ligne) réservée à l'administrateur.
import { EditRow } from "@/components/record-editor";
import { PdfPreviewButton } from "@/components/pdf-preview-button";
import { prisma } from "@/lib/prisma";
import { amount } from "@/lib/format";
import { scopeAgencyIds, type SessionContext } from "@/lib/session";

const METHOD: Record<string, string> = { cash: "Espèces", bank: "Virement", mobile_money: "Mobile Money", check: "Chèque" };

export async function PaymentHistory({ ctx, kind, editable = false }: { ctx: SessionContext; kind: "customerPayment" | "supplierPayment"; editable?: boolean }) {
  const where = { companyId: ctx.companyId!, agencyId: { in: scopeAgencyIds(ctx) }, amount: { gt: 0 } };
  const customer = kind === "customerPayment";
  const rows = customer
    ? (await prisma.customerPayment.findMany({ where, orderBy: { paidAt: "desc" }, take: 150, include: { customer: true, document: true } }))
        .map((p) => ({ ...p, party: p.customer.name, piece: p.document?.reference ?? "Avance" }))
    : (await prisma.supplierPayment.findMany({ where, orderBy: { paidAt: "desc" }, take: 150, include: { supplier: true, invoice: true } }))
        .map((p) => ({ ...p, party: p.supplier.name, piece: p.invoice?.reference ?? "—" }));
  const cells = (p: (typeof rows)[number]) => (
    <>
      <td className="cell-muted">{p.paidAt.toISOString().slice(0, 10)}</td>
      <td className="cell-strong">{p.party}</td>
      <td className="num">{p.piece}</td>
      <td>{METHOD[p.method] ?? p.method}</td>
      <td className="num cell-strong">{amount(Number(p.amount))}</td>
      <td>
        <PdfPreviewButton
          url={`/api/reglements/${p.id}/pdf?kind=${customer ? "client" : "fournisseur"}`}
          title={`Reçu — ${p.party}`}
          label="Aperçu"
          className="btn btn-secondary btn-sm"
        />
      </td>
    </>
  );
  return (
    <section className="card">
      <header className="card-head"><div><h2>Règlements enregistrés</h2><p>{editable ? "Aperçu et impression du reçu ; cliquer sur une ligne pour la modifier (date comprise) ou la supprimer (administrateur)." : "Aperçu et impression du reçu de chaque règlement."}</p></div></header>
      <div className="table-wrap">
        <table className="tbl">
          <thead><tr><th>Date</th><th>{customer ? "Client" : "Fournisseur"}</th><th>Facture</th><th>Mode</th><th className="num">Montant</th><th>Reçu</th></tr></thead>
          <tbody>
            {rows.map((p) => editable
              ? <EditRow key={p.id} kind={kind} id={p.id}>{cells(p)}</EditRow>
              : <tr key={p.id}>{cells(p)}</tr>)}
            {rows.length === 0 && <tr><td colSpan={6} style={{ textAlign: "center", padding: 24, color: "var(--muted)" }}>Aucun règlement.</td></tr>}
          </tbody>
        </table>
      </div>
    </section>
  );
}
