import { redirect } from "next/navigation";
import { connection } from "next/server";
import { getSessionContext } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { certificationMap, getSfecConfig } from "@/lib/sfec";
import { SfecWindow } from "./sfec-window";

export const instant = false;

export default async function FacturationCertifieePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await connection();
  const ctx = await getSessionContext();
  if (!ctx) redirect("/connexion");
  if (!ctx.can("sales", "view")) redirect("/espace");
  const sp = await searchParams;
  const filter = sp.statut === "certifie" || sp.statut === "erreur" || sp.statut === "tous" ? sp.statut : "a-certifier";
  const companyId = ctx.companyId!;
  const [config, docs] = await Promise.all([
    getSfecConfig(companyId),
    prisma.salesDocument.findMany({
      where: { companyId, type: { in: ["INVOICE", "CREDIT_NOTE"] }, status: { in: ["VALIDATED", "PARTIALLY_PAID", "PAID"] }, ...(ctx.agency ? { agencyId: ctx.agency.id } : {}) },
      select: { id: true, reference: true, type: true, issueDate: true, total: true, customer: { select: { name: true } } },
      orderBy: { issueDate: "desc" }, take: 400,
    }),
  ]);
  const certs = await certificationMap(companyId, docs.map((d) => d.id));
  const rows = docs.map((d) => {
    const c = certs.get(d.id);
    return {
      id: d.id, reference: d.reference, type: d.type, date: d.issueDate.toISOString().slice(0, 10), total: Number(d.total), customer: d.customer.name,
      status: (c?.status ?? "pending") as "certified" | "error" | "pending",
      code: c?.shortSignature ?? null, certifiedAt: c?.certificationDate ?? null, error: c?.error ?? null,
      details: c?.details?.map((x) => `${x.field ?? ""} ${x.message ?? ""}`.trim()) ?? [], env: c?.env ?? null,
    };
  });
  const counts = { certified: rows.filter((r) => r.status === "certified").length, error: rows.filter((r) => r.status === "error").length, pending: rows.filter((r) => r.status === "pending").length };
  const shown = rows.filter((r) => filter === "tous" || (filter === "certifie" ? r.status === "certified" : filter === "erreur" ? r.status === "error" : r.status !== "certified"));
  return (
    <SfecWindow
      config={{ enabled: config.enabled, env: config.env, autoCertify: config.autoCertify, hasKey: !!config.apiKey, keyHint: config.apiKey ? `…${config.apiKey.slice(-4)}` : "" }}
      canConfigure={ctx.profile.scope !== "agency" && ctx.can("administration", "edit")}
      canCertify={ctx.can("sales", "validate") || ctx.can("sales", "create") || ctx.can("sales", "edit")}
      rows={shown} counts={counts} filter={filter}
    />
  );
}
