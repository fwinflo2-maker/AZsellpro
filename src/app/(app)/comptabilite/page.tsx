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
  listLettrageLines,
} from "@/lib/compta";
import { dateFr } from "@/lib/format";
import { prisma } from "@/lib/prisma";
import { ComptabiliteClient } from "./compta-client";

export const instant = false;

export default async function ComptabilitePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await connection();
  const ctx = await getSessionContext();
  if (!ctx) redirect("/connexion");
  if (!ctx.can("accounting", "view")) redirect("/espace");

  const params = await searchParams;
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

  const [fiscalYear, balance, entries, journals, accounts, livre, fluxLines, lettrageLines, extournes] = await Promise.all([
    getCurrentFiscalYear(companyId),
    getBalance(companyId, analyticIds),
    listJournalEntries(companyId, {
      agencyIds: analyticIds,
      search: str(params.q) ?? undefined,
      take: 120,
    }),
    listJournals(companyId),
    listAccounts(companyId),
    accountId ? getGrandLivre(companyId, accountId, analyticIds) : Promise.resolve([]),
    // Mouvements des comptes de trésorerie (classe 5) pour le flux.
    prisma.journalEntryLine.findMany({
      where: {
        entry: { companyId },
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
      fiscalYear={fiscalYear ? { id: fiscalYear.id, label: fiscalYear.label, status: fiscalYear.status } : null}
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
    />
  );
}
