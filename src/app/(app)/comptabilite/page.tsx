import { redirect } from "next/navigation";
import { COMPTA_ROUTES, type ComptaTab } from "./render";

export const instant = false;

export default async function ComptabilitePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  // Ancienne page à onglets (?tab=…) → fenêtre de l'état demandé, filtres conservés.
  const params = await searchParams;
  const tab = typeof params.tab === "string" && params.tab in COMPTA_ROUTES ? (params.tab as ComptaTab) : "journaux";
  const rest = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (k !== "tab" && typeof v === "string") rest.set(k, v);
  const qs = rest.toString();
  redirect(`${COMPTA_ROUTES[tab]}${qs ? `?${qs}` : ""}`);
}

