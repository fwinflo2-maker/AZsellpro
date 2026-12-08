import { redirect } from "next/navigation";
import { connection } from "next/server";
import { getSessionContext } from "@/lib/session";
import { categoryPaths, listCategories } from "@/lib/categories";
import { CategoriesWindow } from "./categories-window";

export const instant = false;

/** Fenêtre « Catégories d'articles » (familles et sous-familles). */
export default async function CategoriesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  await connection();
  const ctx = await getSessionContext();
  if (!ctx) redirect("/connexion");
  if (!ctx.can("stock", "view")) redirect("/espace");

  const rows = await listCategories(ctx.companyId!);
  const paths = categoryPaths(rows);
  const id = typeof sp.id === "string" ? sp.id : null;

  return (
    <CategoriesWindow
      key={id ?? "new"}
      rows={rows.map((r) => ({ ...r, path: paths.get(r.id) ?? r.name }))}
      canCreate={ctx.can("stock", "create") || ctx.can("stock", "edit")}
      canEdit={ctx.can("stock", "edit")}
      canDelete={ctx.can("stock", "delete") || ctx.can("stock", "edit")}
      initialEditId={id}
    />
  );
}
