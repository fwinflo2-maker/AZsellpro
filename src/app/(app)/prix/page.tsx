import { redirect } from "next/navigation";
import { connection } from "next/server";
import { getSessionContext } from "@/lib/session";
import { canSeeCost, loadItems } from "../stocks/data";
import { PrixWindow } from "./prix-window";

export const instant = false;

export default async function PrixPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const article = (await searchParams).article;
  await connection();
  const ctx = await getSessionContext();
  if (!ctx) redirect("/connexion");
  if (!ctx.can("stock", "view")) redirect("/espace");

  const items = await loadItems(ctx);
  const sku = items.find((i) => i.id === article)?.sku ?? "";
  return (
    <PrixWindow
      key={sku}
      initialSearch={sku}
      items={items}
      canEdit={ctx.can("stock", "edit")}
      canSeeCost={canSeeCost(ctx)}
    />
  );
}
