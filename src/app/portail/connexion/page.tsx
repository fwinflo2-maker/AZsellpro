import { connection } from "next/server";
import { redirect } from "next/navigation";
import { getPortalContext } from "@/lib/customer-portal";

export const instant = false;

/** Les clients utilisent la même interface de connexion que les employés. */
export default async function PortalLoginPage() {
  await connection();
  if (await getPortalContext()) redirect("/portail");
  redirect("/connexion");
}
