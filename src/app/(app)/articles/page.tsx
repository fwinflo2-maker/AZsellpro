import { redirect } from "next/navigation";
import { connection } from "next/server";
import { getSessionContext } from "@/lib/session";
import { canSeeCost, loadAgencies, loadItems, loadStockTotals } from "../stocks/data";
import { ArticlesWindow } from "./articles-window";
import { prisma } from "@/lib/prisma";

export const instant = false;

export default async function ArticlesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  await connection();
  const ctx = await getSessionContext();
  if (!ctx) redirect("/connexion");
  if (!ctx.can("stock", "view")) redirect("/espace");

  const [items, agencies, totals, categories] = await Promise.all([
    loadItems(ctx), loadAgencies(ctx), loadStockTotals(ctx),
    prisma.itemCategory.findMany({ where: { companyId: ctx.companyId! }, select: { name: true }, orderBy: { name: "asc" } }),
  ]);
  const taxes = await prisma.taxRate.findMany({
    where: { companyId: ctx.companyId!, type: "VAT", isActive: true },
    select: { id: true, code: true, label: true, rate: true },
    orderBy: { rate: "desc" },
  });
  // « TVA18B » = TVA déductible sur achats : sans objet sur une fiche article (vente).
  const saleTaxes = taxes.filter((t) => t.code !== "TVA18B");
  const defaultTax = taxes.find((t) => t.code === "TVA");
  const id = typeof sp.id === "string" ? sp.id : null;

  return (
    <ArticlesWindow
      key={id ?? "new"}
      items={items}
      categoryNames={categories.map((c) => c.name)}
      stock={totals}
      agencies={agencies.mine}
      defaultAgencyId={ctx.agency?.id ?? agencies.mine[0]?.id ?? ""}
      canCreate={ctx.can("stock", "create")}
      canEdit={ctx.can("stock", "edit")}
      canSeeCost={canSeeCost(ctx)}
      initialEditId={id}
      taxOptions={saleTaxes.map((t) => ({ id: t.id, label: /%/.test(t.label) ? t.label : `${t.label} (${Number(t.rate)} %)`, rate: Number(t.rate) }))}
      defaultTaxLabel={defaultTax ? `${Number(defaultTax.rate)} %` : "18 %"}
      defaultTaxRate={defaultTax ? Number(defaultTax.rate) : 18}
    />
  );
}
