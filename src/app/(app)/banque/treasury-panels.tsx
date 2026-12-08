// Trésorerie par agence et échéances à 7 jours, sous les comptes bancaires.

import { DocStatus, DocType, SessionStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { listBankOverview } from "@/lib/bank";
import { scopeAgencyIds, type SessionContext } from "@/lib/session";
import { amount, dateFr } from "@/lib/format";

const DAY_MS = 24 * 60 * 60 * 1000;

export async function TreasuryPanels({ ctx }: { ctx: SessionContext }) {
  const companyId = ctx.companyId!;
  const agencyIds = scopeAgencyIds(ctx);
  const horizon = new Date();
  horizon.setTime(horizon.getTime() + 7 * DAY_MS);

  const [accounts, agencies, sessions, sales, purchases] = await Promise.all([
    listBankOverview({ companyId, agencyIds, userId: ctx.dbUser?.id ?? null }),
    prisma.agency.findMany({ where: { id: { in: agencyIds }, isActive: true }, select: { id: true, code: true, name: true }, orderBy: { code: "asc" } }),
    prisma.cashSession.findMany({ where: { status: SessionStatus.OPEN, register: { agencyId: { in: agencyIds } } }, include: { register: true, movements: true } }),
    prisma.salesDocument.findMany({
      where: { companyId, agencyId: { in: agencyIds }, type: DocType.INVOICE, status: { in: [DocStatus.VALIDATED, DocStatus.PARTIALLY_PAID] }, dueDate: { lte: horizon } },
      include: { customer: { select: { name: true } } },
      orderBy: { dueDate: "asc" },
      take: 200,
    }),
    prisma.supplierInvoice.findMany({
      where: { companyId, agencyId: { in: agencyIds }, status: { not: "PAID" }, dueDate: { lte: horizon } },
      include: { supplier: { select: { name: true } } },
      orderBy: { dueDate: "asc" },
      take: 200,
    }),
  ]);

  // Caisse : solde théorique des sessions ouvertes.
  const cash = new Map<string, number>();
  for (const s of sessions) {
    const moves = s.movements.reduce((t, m) => t + (m.direction === "IN" ? 1 : -1) * Number(m.amount), 0);
    cash.set(s.register.agencyId, (cash.get(s.register.agencyId) ?? 0) + Number(s.openingAmount) + moves);
  }
  const bankOf = (id: string | null) => accounts.filter((a) => (a.agencyId ?? null) === id).reduce((t, a) => t + a.balance, 0);
  const rows = agencies.map((a) => ({ label: `${a.code} — ${a.name}`, cash: cash.get(a.id) ?? 0, bank: bankOf(a.id) }));
  const central = bankOf(null);
  if (central !== 0) rows.push({ label: "Siège — comptes centraux", cash: 0, bank: central });

  const due = [
    ...sales.map((d) => ({ id: d.id, date: d.dueDate!, incoming: true, party: d.customer.name, reference: d.reference, amount: Number(d.total) - Number(d.paidAmount) })),
    ...purchases.map((d) => ({ id: d.id, date: d.dueDate!, incoming: false, party: d.supplier.name, reference: d.reference, amount: Number(d.total) - Number(d.paidAmount) })),
  ].filter((e) => e.amount > 0.005).sort((a, b) => a.date.getTime() - b.date.getTime());

  return (
    <div className="win-split">
      <section className="card">
        <header className="card-head"><div><h2>Trésorerie par agence</h2><p>Caisses ouvertes et comptes bancaires.</p></div></header>
        <div className="table-wrap">
          <table className="tbl">
            <thead><tr><th>Agence</th><th className="num">Caisse</th><th className="num">Banque</th><th className="num">Total</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.label}><td className="cell-strong">{r.label}</td><td className="num">{amount(r.cash)}</td><td className="num">{amount(r.bank)}</td><td className="num cell-strong">{amount(r.cash + r.bank)}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <section className="card">
        <header className="card-head"><div><h2>Échéances à 7 jours</h2><p>Retards compris : à encaisser et à payer.</p></div></header>
        <div className="table-wrap">
          <table className="tbl">
            <thead><tr><th>Date</th><th>Type</th><th>Tiers</th><th className="num">Montant</th></tr></thead>
            <tbody>
              {due.map((e) => (
                <tr key={e.id}>
                  <td className="cell-muted">{dateFr(e.date.toISOString())}</td>
                  <td><span className={`pill ${e.incoming ? "green" : "red"}`}><i />{e.incoming ? "À encaisser" : "À payer"}</span></td>
                  <td className="cell-strong">{e.party}<div className="cell-muted" style={{ fontSize: 11 }}>{e.reference}</div></td>
                  <td className="num cell-strong">{amount(e.amount)}</td>
                </tr>
              ))}
              {due.length === 0 && <tr><td colSpan={4} style={{ textAlign: "center", padding: 24, color: "var(--muted)" }}>Aucune échéance.</td></tr>}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
