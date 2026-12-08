// Une fenêtre par état comptable : chargement commun + routes.

import { redirect } from "next/navigation";
import { connection } from "next/server";
import { getSessionContext, scopeAgencyIds } from "@/lib/session";
import {
  getBalance,
  getCurrentFiscalYear,
  listJournalEntries,
  listJournals,
  listAccounts,
  getGrandLivre,
  getOpeningBalance,
  listLettrageLines,
} from "@/lib/compta";
import { dateFr } from "@/lib/format";
import { prisma } from "@/lib/prisma";
import { ComptabiliteClient } from "./compta-client";
import { syncStockVariation } from "@/lib/stock-accounting";


/** Un état comptable = une fenêtre (route dédiée). */
export const COMPTA_ROUTES = {
  journaux: "/comptabilite/journal",
  livre: "/comptabilite/grand-livre",
  balance: "/comptabilite/balance",
  lettrage: "/comptabilite/lettrage",
  bilan: "/comptabilite/bilan",
  cr: "/comptabilite/resultat",
  flux: "/comptabilite/flux",
} as const;

export type ComptaTab = keyof typeof COMPTA_ROUTES;

export async function renderComptaWindow(tab: ComptaTab, params: Record<string, string | string[] | undefined>) {
  await connection();
  const ctx = await getSessionContext();
  if (!ctx) redirect("/connexion");
  if (!ctx.can("accounting", "view")) redirect("/espace");

  const str = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? null;
  const scopeIds = scopeAgencyIds(ctx);
  const companyId = ctx.companyId!;

  // Filtre analytique par agence (?agence=CODE) — borné au périmètre utilisateur.
  const agencies = scopeIds.length
    ? await prisma.agency.findMany({
        where: { id: { in: scopeIds }, isActive: true },
        select: { id: true, code: true, name: true },
        orderBy: { code: "asc" },
      })
    : [];
  const agencyParam = str(params.agence);
  const agencyFilter = agencyParam && agencyParam !== "ALL"
    ? agencies.find((a) => a.code === agencyParam) ?? null
    : null;
  // undefined = pas de filtre analytique ; tableau = restreint aux agences données (+ lignes sans analytique).
  const analyticIds = agencyFilter
    ? [agencyFilter.id]
    : ctx.profile.scope === "all"
      ? undefined
      : scopeIds;

  const accountId = str(params.compte);
  const journalCode = str(params.journal);
  const lettrageAccountId = str(params.lettrageCompte);

  // Exercice affiché : ?exercice=<id>, sinon le plus récent. Balance, bilan,
  // compte de résultat, grand livre et flux sont bornés à cet exercice.
  const exParam = str(params.exercice);
  const fiscalYear = exParam
    ? await prisma.fiscalYear.findFirst({ where: { id: exParam, companyId } }) ?? await getCurrentFiscalYear(companyId)
    : await getCurrentFiscalYear(companyId);
  const fyPeriod = fiscalYear ? { startDate: fiscalYear.startDate, endDate: fiscalYear.endDate } : null;
  const fiscalYears = await prisma.fiscalYear.findMany({ where: { companyId }, orderBy: { startDate: "desc" }, select: { id: true, label: true } });

  await syncStockVariation(companyId);
  const [balance, entries, journals, accounts, livre, livreOpening, fluxLines, lettrageLines, extournes] = await Promise.all([
    getBalance(companyId, analyticIds, fyPeriod),
    listJournalEntries(companyId, {
      agencyIds: analyticIds,
      search: str(params.q) ?? undefined,
      take: 120,
    }),
    listJournals(companyId),
    listAccounts(companyId),
    accountId ? getGrandLivre(companyId, accountId, analyticIds, fyPeriod) : Promise.resolve([]),
    accountId && fyPeriod ? getOpeningBalance(companyId, accountId, analyticIds, fyPeriod) : Promise.resolve({ debit: 0, credit: 0 }),
    // Mouvements des comptes de trésorerie (classe 5) pour le flux.
    prisma.journalEntryLine.findMany({
      where: {
        entry: { companyId, ...(fyPeriod ? { entryDate: { gte: fyPeriod.startDate, lte: fyPeriod.endDate } } : {}) },
        account: { class: 5 },
        ...(analyticIds ? { OR: [{ agencyId: null }, { agencyId: { in: analyticIds } }] } : {}),
      },
      include: { account: { select: { code: true, label: true } } },
    }),
    listLettrageLines(companyId, {
      accountId: lettrageAccountId ?? undefined,
      agencyIds: analyticIds,
    }),
    prisma.journalEntry.findMany({
      where: { companyId, sourceType: "extourne", sourceId: { not: null } },
      select: { sourceId: true },
    }),
  ]);
  const reversedIds = new Set(extournes.map((e) => e.sourceId!).filter(Boolean));

  const journalIdFilter = journalCode
    ? journals.find((j) => j.code === journalCode)?.id
    : undefined;
  const filteredEntries = journalIdFilter
    ? entries.filter((e) => e.journalId === journalIdFilter)
    : entries;

  // Agrégation des flux par compte de trésorerie.
  const fluxByAccount = new Map<string, { code: string; label: string; debit: number; credit: number }>();
  for (const l of fluxLines) {
    const row = fluxByAccount.get(l.account.code) ?? {
      code: l.account.code,
      label: l.account.label,
      debit: 0,
      credit: 0,
    };
    row.debit += Number(l.debit);
    row.credit += Number(l.credit);
    fluxByAccount.set(l.account.code, row);
  }

  return (
    <ComptabiliteClient
      key={tab}
      fiscalYear={fiscalYear ? { id: fiscalYear.id, label: fiscalYear.label, status: fiscalYear.status } : null}
      fiscalYears={fiscalYears}
      balance={balance}
      entries={filteredEntries.map((e) => ({
        id: e.id,
        date: dateFr(e.entryDate),
        journal: e.journal.code,
        journalLabel: e.journal.label,
        journalId: e.journalId,
        reference: e.reference,
        label: e.label,
        posted: e.isPosted,
        isReversed: e.sourceType === "extourne" || reversedIds.has(e.id),
        debit: Math.round(e.lines.reduce((s, l) => s + Number(l.debit), 0) * 100) / 100,
        credit: Math.round(e.lines.reduce((s, l) => s + Number(l.credit), 0) * 100) / 100,
        lines: e.lines.map((l) => ({
          code: l.account.code,
          label: l.account.label,
          debit: Number(l.debit),
          credit: Number(l.credit),
          agencyId: l.agencyId,
        })),
      }))}
      journals={journals.map((j) => ({ id: j.id, code: j.code, label: j.label }))}
      accounts={accounts.map((a) => ({ id: a.id, code: a.code, label: a.label, class: a.class }))}
      livre={
        accountId
          ? {
              account: accounts.find((a) => a.id === accountId) ?? null,
              opening: Math.round((livreOpening.debit - livreOpening.credit) * 100) / 100,
              rows: livre.map((l) => ({
                id: l.id,
                date: dateFr(l.entry.entryDate),
                journal: l.entry.journal.code,
                reference: l.entry.reference,
                label: l.entry.label,
                debit: Number(l.debit),
                credit: Number(l.credit),
              })),
            }
          : null
      }
      flux={[...fluxByAccount.values()].sort((a, b) => a.code.localeCompare(b.code, "fr", { numeric: true }))}
      agencies={agencies.map((a) => ({ code: a.code, name: a.name }))}
      agencyFilter={agencyFilter?.code ?? "ALL"}
      journalFilter={journalCode}
      accountFilter={accountId}
      lettrageAccountFilter={lettrageAccountId}
      lettrageLines={lettrageLines.map((l) => ({
        id: l.id,
        accountId: l.account.id,
        accountCode: l.account.code,
        accountLabel: l.account.label,
        date: dateFr(l.entry.entryDate),
        journal: l.entry.journal.code,
        reference: l.entry.reference,
        label: l.entry.label,
        debit: Number(l.debit),
        credit: Number(l.credit),
        lettrage: l.lettrage,
      }))}
      query={new URLSearchParams(
        Object.entries(params).flatMap(([k, v]) =>
          typeof v === "string" ? [[k, v] as [string, string]] : [],
        ),
      ).toString()}
      canEdit={ctx.can("accounting", "edit")}
      canReverse={ctx.hasSpecial("EXTOURNER_ECRITURE")}
      canClose={ctx.can("accounting", "close")}
      canExport={ctx.can("accounting", "export")}
      initialTab={tab}
      lockTab={tab}
      basePath={COMPTA_ROUTES[tab]}
    />
  );
}
