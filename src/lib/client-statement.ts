// Relevé d'un compte client pour l'impression. Client en compte : le relevé
// comptable (grand livre), le même que /releves. Acheteur au comptoir : ses
// pièces sont sur le compte COMPT-OIR, le relevé est donc tiré de ses factures,
// avoirs et versements. Solde positif = le client doit.

import { DocStatus, DocType } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { accountScope } from "@/lib/customer-portal";
import { buildStatement, todayIso, type Statement, type StatementLine } from "@/lib/account-statement";
import { PAYMENT_LABELS } from "@/lib/document-helpers";
import type { SessionContext } from "@/lib/session";

const round = (v: number) => Math.round(v * 100) / 100;
const fr = (d: Date) => d.toISOString().slice(0, 10).split("-").reverse().join("/");

export async function clientStatement(ctx: SessionContext, account: { id: string; kind: "customer" | "counter"; name: string }): Promise<Statement | null> {
  if (account.kind === "customer") return buildStatement(ctx, "client", account.id, "2000-01-01", todayIso());

  const companyId = ctx.companyId!;
  const scope = await accountScope(companyId, account.id);
  const [documents, payments] = await Promise.all([
    prisma.salesDocument.findMany({
      where: { AND: [scope.documents, { status: { in: [DocStatus.VALIDATED, DocStatus.PARTIALLY_PAID, DocStatus.PAID] }, type: { in: [DocType.INVOICE, DocType.CREDIT_NOTE] } }] },
      select: { type: true, reference: true, issueDate: true, total: true, lines: { select: { description: true, quantity: true } } },
    }),
    prisma.customerPayment.findMany({ where: scope.payments, select: { paidAt: true, method: true, amount: true, reference: true, document: { select: { reference: true } } } }),
  ]);

  const events: { at: Date; line: Omit<StatementLine, "balance"> }[] = [
    ...documents.map((d) => {
      const credit = d.type === DocType.CREDIT_NOTE;
      return {
        at: d.issueDate,
        line: {
          date: fr(d.issueDate), time: "", type: credit ? "Avoir" : "Facture", number: d.reference, ref: "",
          label: credit ? "Avoir" : "Facture", detail: d.lines.map((l) => `${l.description} × ${Number(l.quantity)}`),
          debit: credit ? 0 : Number(d.total), credit: credit ? Number(d.total) : 0,
        },
      };
    }),
    ...payments.map((p) => {
      const value = Number(p.amount);
      return {
        at: p.paidAt,
        line: {
          date: fr(p.paidAt), time: "", type: value < 0 ? "Remboursement" : "Règlement", number: p.document?.reference ?? "", ref: "",
          label: [p.document ? PAYMENT_LABELS[p.method] ?? p.method : `Avance — ${PAYMENT_LABELS[p.method] ?? p.method}`, p.reference].filter(Boolean).join(" · "),
          detail: [], debit: value < 0 ? -value : 0, credit: value > 0 ? value : 0,
        },
      };
    }),
  ].sort((a, b) => a.at.getTime() - b.at.getTime());

  let balance = 0;
  const lines = events.map(({ line }) => {
    balance = round(balance + line.debit - line.credit);
    return { ...line, balance };
  });
  return {
    accountName: account.name,
    accountNo: "Comptoir",
    opening: 0,
    lines,
    totalDebit: round(lines.reduce((s, l) => s + l.debit, 0)),
    totalCredit: round(lines.reduce((s, l) => s + l.credit, 0)),
    closing: balance,
    agency: "",
  };
}
