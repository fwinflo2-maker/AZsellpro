import { connection } from "next/server";
import { redirect } from "next/navigation";
import { getSessionContext } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { getSettings, DEFAULT_ACCOUNT_KEYS } from "@/lib/settings";
import { getPlanVersionStatus } from "@/lib/ohada-migration";
import { listBackups } from "@/lib/backups";
import { listImports, IMPORT_SPECS, type ImportKind } from "@/lib/imports";
import { ParametrageClient } from "./parametrage-client";
import { AdminTabs } from "../admin-tabs";
import { ensureCoffre, notCoffre } from "@/lib/coffre";

export const instant = false;

export default async function ParametragePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await connection();
  const ctx = await getSessionContext();
  if (!ctx) redirect("/connexion");
  if (!ctx.can("administration", "view")) redirect("/dashboard");
  // Le paramétrage entreprise est national : réservé au périmètre entreprise.
  if (ctx.profile.scope === "agency") redirect("/administration");
  const companyId = ctx.companyId!;
  const params = await searchParams;
  const initialTab = Array.isArray(params.tab) ? params.tab[0] : params.tab;

  // Le coffre-fort reçoit les recettes : il existe dès la première visite.
  const coffre = await ensureCoffre(companyId, ctx.dbUser?.id).catch(() => null);

  const [company, fiscalYears, currencies, taxRates, sequences, agencies, templates, accounts, settings, docSettings, backups, imports, planStatus, registers, banks] = await Promise.all([
    prisma.company.findUnique({ where: { id: companyId } }),
    prisma.fiscalYear.findMany({ where: { companyId }, orderBy: { startDate: "desc" } }),
    prisma.currency.findMany({ where: { companyId }, orderBy: { code: "asc" } }),
    prisma.taxRate.findMany({ where: { companyId }, orderBy: { code: "asc" } }),
    prisma.documentSequence.findMany({ where: { companyId }, orderBy: [{ docType: "asc" }, { agencyId: "asc" }] }),
    prisma.agency.findMany({ where: { companyId }, select: { id: true, code: true, name: true }, orderBy: { code: "asc" } }),
    prisma.documentTemplate.findMany({ where: { companyId }, orderBy: [{ docType: "asc" }, { name: "asc" }] }),
    prisma.account.findMany({ where: { companyId, isActive: true }, select: { id: true, code: true, label: true, class: true, parentId: true }, orderBy: { code: "asc" } }),
    getSettings(companyId, "account."),
    getSettings(companyId, "document."),
    listBackups(companyId, 30),
    listImports(companyId, undefined, 30),
    getPlanVersionStatus(companyId),
    prisma.cashRegister.findMany({ where: { ...notCoffre, agency: { companyId } }, include: { agency: { select: { name: true } } }, orderBy: [{ agency: { name: "asc" } }, { code: "asc" }] }),
    prisma.bankAccount.findMany({ where: { companyId, isActive: true }, orderBy: { name: "asc" } }),
  ]);

  const agencyLabel = new Map(agencies.map((a) => [a.id, `${a.code} — ${a.name}`]));
  const defaultAccounts: Record<string, string> = {};
  for (const [k, v] of settings) defaultAccounts[k.slice("account.".length)] = String(v.value);
  const strSetting = (k: string) => {
    const v = docSettings.get(k)?.value;
    return typeof v === "string" ? v : "";
  };

  return (
    <div className="page-stack erp-home" style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <AdminTabs />
      <header className="page-head erp-home-head">
        <div>
          <span className="eyebrow">Administration · paramétrage</span>
          <h1>Paramétrage de l&apos;entreprise</h1>
          <p>Société, exercices, référentiels, numérotations, modèles, plan comptable, sauvegardes et imports — tout est versionné et audité.</p>
        </div>
      </header>
      <ParametrageClient
        initialTab={initialTab}
        planStatus={planStatus}
        coffreAgency={coffre?.agencyName ?? null}
        registers={registers.map((r) => ({ id: r.id, code: r.code, name: r.name, agency: r.agency.name, isActive: r.isActive }))}
        banks={banks.map((b) => ({ id: b.id, name: b.name, bankName: b.bankName ?? "" }))}
        canCreateRegister={ctx.can("cash", "edit") || ctx.can("administration", "edit")}
        canCreateBank={ctx.can("bank", "create")}
        canEdit={ctx.can("administration", "edit")}
        canDelete={ctx.can("administration", "delete")}
        canClose={ctx.can("administration", "close")}
        canReopen={ctx.hasSpecial("ROUVRIR_PERIODE")}
        canExport={ctx.can("administration", "export")}
        company={company ? {
          name: company.name, legalForm: company.legalForm ?? "", taxId: company.taxId ?? "",
          rccm: company.rccm ?? "", shareCapital: company.shareCapital != null ? Number(company.shareCapital) : null,
          address: company.address ?? "", phone: company.phone ?? "", email: company.email ?? "",
          country: company.country, currency: company.currency, logoUrl: company.logoUrl ?? "",
          documentHeader: strSetting("document.header"),
          documentFooter: strSetting("document.footer"),
          quoteLabel: strSetting("document.quote_label") || "DEVIS / FACTURE PROFORMA",
        } : null}
        fiscalYears={fiscalYears.map((f) => ({
          id: f.id, label: f.label, status: f.status,
          startDate: f.startDate.toISOString().slice(0, 10), endDate: f.endDate.toISOString().slice(0, 10),
        }))}
        currencies={currencies.map((c) => ({
          id: c.id, code: c.code, name: c.name, symbol: c.symbol ?? "", rate: Number(c.rate),
          effectiveFrom: c.effectiveFrom?.toISOString().slice(0, 10) ?? "", isActive: c.isActive,
        }))}
        taxRates={taxRates.map((t) => ({
          id: t.id, code: t.code, label: t.label, rate: Number(t.rate), type: t.type,
          effectiveFrom: t.effectiveFrom?.toISOString().slice(0, 10) ?? "",
          effectiveTo: t.effectiveTo?.toISOString().slice(0, 10) ?? "", isActive: t.isActive,
        }))}
        sequences={sequences.map((s) => ({
          id: s.id, docType: s.docType, agencyId: s.agencyId, agencyLabel: s.agencyId ? agencyLabel.get(s.agencyId) ?? s.agencyId : "Central",
          prefix: s.prefix, nextNumber: s.nextNumber, padding: s.padding, pattern: s.pattern,
        }))}
        agencies={agencies}
        templates={templates.map((t) => ({
          id: t.id, docType: t.docType, name: t.name,
          headerText: t.headerText ?? "", footerText: t.footerText ?? "", legalMentions: t.legalMentions ?? "",
          showLogo: t.showLogo, showPrices: t.showPrices, isDefault: t.isDefault,
        }))}
        accounts={accounts.map((a) => ({ id: a.id, code: a.code, label: a.label, class: a.class, parentId: a.parentId }))}
        defaultAccounts={defaultAccounts}
        defaultAccountKeys={[...DEFAULT_ACCOUNT_KEYS]}
        backups={backups.map((b) => ({
          id: b.id, kind: b.kind, status: b.status, filePath: b.filePath ?? "",
          sizeBytes: b.sizeBytes ?? 0, startedAt: b.startedAt.toISOString().slice(0, 16).replace("T", " "),
          finishedAt: b.finishedAt?.toISOString().slice(0, 16).replace("T", " ") ?? "", error: b.error ?? "",
        }))}
        imports={imports.map((i) => ({
          id: i.id, kind: i.kind, fileName: i.fileName,
          totalRows: i.totalRows, okRows: i.okRows,
          createdAt: i.createdAt.toISOString().slice(0, 16).replace("T", " "),
          issues: Array.isArray(i.report) ? [] : ((i.report as { issues?: unknown[] })?.issues ?? []).slice(0, 5) as { row: number; field: string; message: string }[],
        }))}
        importSpecs={Object.fromEntries(Object.entries(IMPORT_SPECS).map(([k, v]) => [k, { label: v.label, columns: v.columns, required: v.required }])) as Record<ImportKind, { label: string; columns: string; required: string[] }>}
      />
    </div>
  );
}
