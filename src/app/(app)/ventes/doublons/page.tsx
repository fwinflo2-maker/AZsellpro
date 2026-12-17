import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Copy } from "lucide-react";
import { Window } from "@/components/window";
import { canEditValidated } from "@/lib/admin-invoice-edit";
import { findDuplicateInvoices, type DuplicateInvoice } from "@/lib/duplicate-invoices";
import { amount, dateFr } from "@/lib/format";
import { getSessionContext } from "@/lib/session";
import { DuplicatesList } from "./duplicates-list";

export const instant = false;

const time = new Intl.DateTimeFormat("fr-FR", { timeZone: "Africa/Brazzaville", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

const state = (d: DuplicateInvoice) =>
  `${d.draft ? "brouillon" : "validée"} · saisie le ${time.format(d.createdAt)}${d.paid > 0 ? ` · encaissé ${amount(d.paid)}` : ""}`;

export default async function DuplicateInvoicesPage() {
  await connection();
  const ctx = await getSessionContext();
  if (!ctx?.companyId) redirect("/connexion");
  if (!canEditValidated(ctx)) redirect("/espace");
  const groups = await findDuplicateInvoices(ctx);

  return (
    <Window
      domain="ventes"
      eyebrow="Ventes"
      title="Factures en double"
      subtitle="Même client, même date et mêmes lignes. Vérifiez avant de supprimer : deux ventes identiques peuvent être réelles. Une facture déjà validée est annulée (stock et comptabilité corrigés)."
      icon={Copy}
    >
      <DuplicatesList
        rows={groups.map((g) => ({
          customer: g.customer,
          date: dateFr(g.date),
          total: amount(g.total),
          original: { id: g.original.id, reference: g.original.reference, state: state(g.original) },
          copies: g.copies.map((c) => ({ id: c.id, reference: c.reference, state: state(c), likely: c.likely })),
        }))}
      />
    </Window>
  );
}
