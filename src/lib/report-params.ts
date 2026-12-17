// Lecture des critères d'un état (/rapports/etats et son export), avec
// contrôle du périmètre agences de l'utilisateur.

import type { SessionContext } from "@/lib/session";
import { seesMargins } from "@/lib/classic-home";
import { canViewPerformance } from "@/lib/direction";
import { REPORTS, type ReportDef, type ReportParams } from "@/lib/report-builder";

const ISO = /^\d{4}-\d{2}-\d{2}$/;

export function canUseReports(ctx: SessionContext): boolean {
  return ctx.can("reports", "view") || canViewPerformance(ctx);
}

/** Agences sur lesquelles l'utilisateur peut tirer un état. */
export function reportAgencyIds(ctx: SessionContext): string[] {
  return ctx.agencyIds.length ? ctx.agencyIds : ctx.agency ? [ctx.agency.id] : [];
}

/** États visibles par l'utilisateur. */
export function availableReports(ctx: SessionContext): ReportDef[] {
  const margins = seesMargins(ctx);
  const purchases = ctx.can("purchases", "view");
  return REPORTS.filter((r) => (!r.marginsOnly || margins) && (!r.purchasesOnly || purchases));
}

export function readReportParams(ctx: SessionContext, get: (k: string) => string | null) {
  const today = new Date().toISOString().slice(0, 10);
  const du = ISO.test(get("du") ?? "") ? get("du")! : `${today.slice(0, 8)}01`;
  const auRaw = get("au") ?? "";
  const au = ISO.test(auRaw) && auRaw >= du ? auRaw : today;
  // Toutes les agences autorisées (pas seulement l'agence de travail en cours) :
  // « Toutes les agences » ou une agence précise au choix.
  const scope = reportAgencyIds(ctx);
  const agence = get("agence") ?? "";
  const agencyIds = agence && scope.includes(agence) ? [agence] : scope;
  const list = availableReports(ctx);
  const type = list.find((r) => r.id === get("etat"))?.id ?? null;
  const params: ReportParams = {
    companyId: ctx.companyId!,
    agencyIds,
    du,
    au,
    repId: get("vendeuse") || null,
    itemId: get("article") || null,
    categoryId: get("categorie") || null,
    customerId: get("client") || null,
    supplierId: get("fournisseur") || null,
    clientKind: get("liste") === "confirmes" ? "confirmes" : get("liste") === "comptoir" ? "comptoir" : null,
    margins: seesMargins(ctx),
    today,
  };
  return { type, params, agence, list };
}
