import { logoDisplayUrl } from "@/lib/logo-cutout";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { DocStatus, DocType } from "@prisma/client";
import { getSessionContext, scopeAgencyIds } from "@/lib/session";
import { listCustomers, listItems, getDefaultVatRate, getItemTaxRates, ensureCounterCustomer, isCounterCustomer } from "@/lib/sales";
import { peekReference } from "@/lib/refs";
import { prisma } from "@/lib/prisma";
import { isCashier } from "@/lib/classic-home";
import { NewInvoiceForm } from "./new-invoice-form";
import { FreshOnReturn } from "@/components/fresh-on-return";

export const instant = false;

const TYPE_LABEL: Record<DocType, string> = {
  QUOTE: "Devis",
  ORDER: "Commande",
  DELIVERY: "Livraison",
  INVOICE: "Facture",
  CREDIT_NOTE: "Avoir",
};

const STATUS_LABEL: Record<DocStatus, string> = {
  DRAFT: "Brouillon",
  VALIDATED: "Validée",
  PARTIALLY_PAID: "Partielle",
  PAID: "Payée",
  CANCELLED: "Annulée",
};

export default async function NouvelleFacturePage({ searchParams }: { searchParams: Promise<{ client?: string; devis?: string; saisie?: string }> }) {
  const { client: clientParam, devis: devisParam, saisie } = await searchParams;
  await connection();
  const ctx = await getSessionContext();
  if (!ctx) redirect("/connexion");
  if (!ctx.can("sales", "create")) redirect("/ventes");

  const companyId = ctx.companyId!;
  const agencyIds = scopeAgencyIds(ctx);

  const itemTax = await getItemTaxRates(companyId);
  await ensureCounterCustomer(companyId);
  const [customers, items, docs, stockLevels, openBalances, agencies, vatRate, company, docSettings] = await Promise.all([
    listCustomers(companyId),
    listItems(companyId),
    prisma.salesDocument.findMany({
      where: { companyId, agencyId: { in: agencyIds.length ? agencyIds : ["_"] } },
      include: { lines: true },
      orderBy: { createdAt: "desc" },
      take: 400,
    }),
    prisma.stockLevel.findMany({
      where: { agencyId: { in: agencyIds.length ? agencyIds : ["_"] } },
      select: { agencyId: true, itemId: true, quantity: true },
    }),
    prisma.salesDocument.groupBy({
      by: ["customerId"],
      where: {
        companyId,
        type: DocType.INVOICE,
        status: { in: [DocStatus.VALIDATED, DocStatus.PARTIALLY_PAID] },
      },
      _sum: { total: true, paidAmount: true },
    }),
    ctx.agencyIds.length
      ? prisma.agency.findMany({ where: { id: { in: ctx.agencyIds } }, select: { id: true, name: true, code: true }, orderBy: { code: "asc" } })
      : Promise.resolve([]),
    getDefaultVatRate(companyId),
    prisma.company.findUnique({
      where: { id: companyId },
      select: {
        name: true, legalForm: true, taxId: true, rccm: true, shareCapital: true,
        address: true, phone: true, email: true, logoUrl: true, currency: true, country: true,
      },
    }),
    prisma.companySetting.findMany({
      where: { companyId, key: { in: ["document.header", "document.footer"] } },
      select: { key: true, value: true },
    }),
  ]);
  const docSettingMap = new Map(docSettings.map((s) => [s.key, typeof s.value === "string" ? s.value.trim() : ""]));

  // Références des factures déjà émises → pour marquer les livraisons « facturées ».
  const invoicedParentIds = new Set(
    docs.filter((d) => d.type === DocType.INVOICE && d.parentId).map((d) => d.parentId),
  );

  const creditUsed: Record<string, number> = {};
  for (const row of openBalances) {
    creditUsed[row.customerId] =
      Number(row._sum.total ?? 0) - Number(row._sum.paidAmount ?? 0);
  }

  const stock: Record<string, Record<string, number>> = {};
  for (const s of stockLevels) {
    (stock[s.agencyId] ??= {})[s.itemId] = Number(s.quantity);
  }

  const advances: Record<string, number> = {};
  const { listAdvances } = await import("@/lib/advances");
  for (const a of await listAdvances(companyId)) {
    // Les avances du comptoir sont nominatives : elles ne concernent pas ce total.
    if (!a.buyerId && a.remaining > 0) advances[a.customerId] = (advances[a.customerId] ?? 0) + a.remaining;
  }
  const { getCentimesRate } = await import("@/lib/centimes");
  const centimesRate = await getCentimesRate(companyId);

  const nextRef = await peekReference(companyId, "FAC");
  const { listSalesReps } = await import("@/lib/sales-reps");
  const salesReps = await listSalesReps(companyId, { activeOnly: true, agencyIds });
  const { listCounterBuyers } = await import("@/lib/counter-buyers");
  const counterBuyers = await listCounterBuyers(companyId);

  const defaultAgencyId = ctx.agency?.id ?? agencies[0]?.id ?? "";

  // « Facturer » un proforma (caissière) : la saisie s'ouvre préremplie.
  let source: React.ComponentProps<typeof NewInvoiceForm>["source"];
  if (devisParam && isCashier(ctx)) {
    const quote = await prisma.salesDocument.findFirst({
      where: { id: devisParam, companyId, agencyId: { in: agencies.map((a) => a.id) }, type: DocType.QUOTE, status: DocStatus.VALIDATED },
      include: { lines: true },
    });
    if (quote) {
      const { documentBuyerMap } = await import("@/lib/counter-buyers");
      const buyer = (await documentBuyerMap([quote.id])).get(quote.id);
      // Une remise globale du proforma est reportée sur les lignes.
      const net = Number(quote.subtotal);
      const keep = net > 0 ? net / (net + Number(quote.discount)) : 1;
      source = {
        id: quote.id,
        reference: quote.reference,
        customerId: quote.customerId,
        agencyId: quote.agencyId,
        buyerName: buyer?.name ?? "",
        buyerPhone: counterBuyers.find((b) => b.id === buyer?.id)?.phone ?? "",
        lines: quote.lines.map((l) => ({
          itemId: l.itemId,
          description: l.description,
          quantity: Number(l.quantity),
          unitPrice: Number(l.unitPrice),
          discount: Math.round((100 - (100 - Number(l.discount)) * keep) * 100) / 100,
        })),
      };
    }
  }

  const { readWip } = await import("@/lib/invoice-wip");
  const wip = ctx.dbUser ? await readWip(companyId, ctx.dbUser.id) : { drafts: [], done: [] };

  return (
    <FreshOnReturn>
    <NewInvoiceForm
      key={source?.id ?? saisie ?? "new"}
      wip={wip}
      resumeId={saisie}
      userId={ctx.dbUser?.id ?? "anon"}
      source={source}
      initialCustomerId={source?.customerId ?? (customers.some((c) => c.id === clientParam) ? clientParam : undefined)}
      customers={[...customers].sort((a, b) => Number(isCounterCustomer(b)) - Number(isCounterCustomer(a))).map((c) => ({
        id: c.id,
        code: c.code,
        name: c.name,
        phone: c.phone,
        email: c.email,
        address: c.address,
        creditLimit: Number(c.creditLimit),
        paymentTermsDays: c.paymentTermsDays,
        isCounter: isCounterCustomer(c),
      }))}
      items={items.map((i) => ({
        id: i.id,
        sku: i.sku,
        barcode: i.barcode,
        name: i.name,
        type: i.type,
        salePrice: Number(i.salePrice),
        taxRate: itemTax.get(i.id) ?? null,
      }))}
      agencies={agencies}
      defaultAgencyId={defaultAgencyId}
      canChooseAgency={ctx.profile.scope === "all"}
      canValidate={ctx.can("sales", "validate") || isCashier(ctx)}
      direct={isCashier(ctx)}
      nextReference={nextRef}
      today={new Date().toISOString().slice(0, 10)}
      vatRate={vatRate}
      centimesRate={centimesRate}
      advances={advances}
      documentHeader={docSettingMap.get("document.header") || null}
      documentFooter={docSettingMap.get("document.footer") || null}
      company={
        company
          ? { ...company, logoUrl: await logoDisplayUrl(company.logoUrl), shareCapital: company.shareCapital != null ? Number(company.shareCapital) : null }
          : {
              name: "Entreprise", legalForm: null, taxId: null, rccm: null, shareCapital: null,
              address: null, phone: null, email: null, logoUrl: null, currency: "XAF", country: "CG",
            }
      }
      creditUsed={creditUsed}
      salesReps={salesReps.map((r) => ({ id: r.id, name: r.name, agencyId: r.agencyId }))}
      counterBuyers={counterBuyers.map((b) => ({ id: b.id, name: b.name, phone: b.phone }))}
      stock={stock}
      documents={docs.map((d) => ({
        id: d.id,
        reference: d.reference,
        type: d.type,
        typeLabel: TYPE_LABEL[d.type],
        status: d.status,
        statusLabel: STATUS_LABEL[d.status],
        issueDate: d.issueDate.toISOString().slice(0, 10),
        total: Number(d.total),
        customerId: d.customerId,
        billed: invoicedParentIds.has(d.id),
        lines: d.lines.map((l) => ({
          itemId: l.itemId,
          description: l.description,
          quantity: Number(l.quantity),
          unitPrice: Number(l.unitPrice),
          discount: Number(l.discount),
        })),
      }))}
    />
    </FreshOnReturn>
  );
}
