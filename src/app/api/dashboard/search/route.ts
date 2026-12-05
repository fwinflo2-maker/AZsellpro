import { NextResponse } from "next/server";
import { connection } from "next/server";

import { globalSearch, SEARCH_SCOPES, type SearchScope } from "@/lib/dashboard-search";
import { getSessionContext, scopeAgencyIds } from "@/lib/session";

export async function GET(request: Request) {
  await connection();
  const ctx = await getSessionContext();
  if (!ctx?.companyId) return NextResponse.json({ hits: [] });

  const url = new URL(request.url);
  const q = url.searchParams.get("q") ?? "";
  const rawScope = url.searchParams.get("scope") ?? "all";
  const scope: SearchScope = (SEARCH_SCOPES as { key: SearchScope }[]).some((s) => s.key === rawScope)
    ? (rawScope as SearchScope)
    : "all";

  // Périmètre agence courant (cookie `azp_agency`) + filtre de la page.
  const agencyIds = scopeAgencyIds(ctx);
  const agencyFilter = url.searchParams.get("agence");
  const scoped = agencyFilter && agencyIds.includes(agencyFilter) ? [agencyFilter] : agencyIds;

  const hits = await globalSearch({ companyId: ctx.companyId, agencyIds: scoped, scope, query: q });
  return NextResponse.json({ hits });
}
