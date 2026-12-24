// Une fenêtre par opération de la caisse coffre.

import { notFound } from "next/navigation";
import { Vault } from "lucide-react";
import { Window } from "@/components/window";
import { prisma } from "@/lib/prisma";
import { amount } from "@/lib/format";
import { listDestinationRegisters } from "@/lib/cash-transfers";
import { loadCoffre } from "../data";
import { CoffreForm, type CoffreOperation } from "../coffre-forms";
import { counterpartChoices } from "@/lib/cash-accounts";

export const instant = false;

const META: Record<CoffreOperation, { title: string; subtitle: string }> = {
  "transfert-agence": { title: "Transférer vers une caisse", subtitle: "Les fonds sortent du coffre ; la caissière confirme la réception dans la caisse choisie (585 / 571)." },
  "versement-banque": { title: "Transférer vers la banque", subtitle: "Les fonds sortent du coffre ; le compte bancaire est crédité quand vous confirmez le dépôt (585 / 571 puis 521 / 585)." },
  "retrait-banque": { title: "Retrait banque", subtitle: "Retrait par chèque, virement ou cash : les fonds entrent dans le coffre (571 / 521)." },
  fournisseur: { title: "Règlement fournisseur", subtitle: "Paiement en espèces d'une facture fournisseur, depuis le coffre (401 / 571)." },
  depense: { title: "Dépense de la caisse coffre", subtitle: "Électricité, eau, loyer, carburant… : choisissez le code de charge SYSCOHADA." },
  entree: { title: "Autre entrée au coffre", subtitle: "Apport, emprunt ou autre recette en espèces reçue directement au coffre." },
};

export default async function CoffreOperationPage({ params }: { params: Promise<{ operation: string }> }) {
  const { operation } = await params;
  if (!Object.hasOwn(META, operation)) notFound();
  const op = operation as CoffreOperation;
  const { ctx, balance } = await loadCoffre();
  const companyId = ctx.companyId!;

  const [banks, registers, invoices] = await Promise.all([
    op === "versement-banque" || op === "retrait-banque"
      ? prisma.bankAccount.findMany({ where: { companyId, isActive: true, OR: [{ agencyId: null }, { agencyId: { in: ctx.agencyIds } }] }, orderBy: { name: "asc" } })
      : [],
    op === "transfert-agence" ? listDestinationRegisters(companyId) : [],
    op === "fournisseur"
      ? prisma.supplierInvoice.findMany({ where: { companyId, agencyId: { in: ctx.agencyIds }, status: { not: "PAID" } }, include: { supplier: { select: { name: true } } }, orderBy: { invoiceDate: "asc" }, take: 500 })
      : [],
  ]);

  return (
    <Window domain="caisses" eyebrow="Trésorerie · caisse coffre" title={META[op].title} subtitle={META[op].subtitle} icon={Vault}>
      <CoffreForm
        key={op}
        operation={op}
        data={{
          accounts: op === "depense" || op === "entree" ? await counterpartChoices(companyId, op === "depense" ? "OUT" : "IN") : [],
          balance,
          banks: banks.map((b) => ({ id: b.id, label: [b.name, b.bankName].filter(Boolean).join(" — "), balance: Number(b.balance) })),
          registers: registers.map((r) => ({ id: r.id, label: `${r.name} — ${r.agencyName}` })),
          invoices: invoices
            .map((i) => ({ id: i.id, remaining: Math.round((Number(i.total) - Number(i.paidAmount)) * 100) / 100, supplier: i.supplier.name, reference: i.reference }))
            .filter((i) => i.remaining > 0.005)
            .map((i) => ({ id: i.id, remaining: i.remaining, label: `${i.supplier} — ${i.reference} · reste ${amount(i.remaining)} FCFA` })),
        }}
      />
    </Window>
  );
}
