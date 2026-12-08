import { redirect } from "next/navigation";

// Clients et fournisseurs ont chacun leur fenêtre.
export default async function TiersPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const tab = (await searchParams).tab;
  redirect(tab === "suppliers" ? "/fournisseurs" : "/clients");
}
