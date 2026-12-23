import { BankTxType } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { nextReference } from "@/lib/refs";
import { postJournalEntry } from "@/lib/accounting";
import { notify } from "@/lib/notifications";
import { logAudit } from "@/lib/audit";
import { ensureAccount } from "@/lib/cash";
import { resolveCounterpart } from "@/lib/cash-accounts";
import { cashCode, openSession } from "@/lib/cash-transfers";
import { CAPITAL_ACCOUNT, assertCapitalContribution } from "@/lib/capital";

/**
 * Workflow bancaire (PROMPT 9 §6) : comptes, entrées diverses, retraits, virements
 * internes, frais bancaires, relevés et rapprochement.
 * Chaque opération met à jour le solde du compte et génère l'écriture
 * comptable correspondante (journal BQ) dans la même transaction —
 * aucune écriture n'est produite deux fois pour une même opération.
 */

export interface BankScope {
  companyId: string;
  agencyIds: string[];
  userId?: string | null;
}

const num = (v: unknown) => Number(v ?? 0);

// ─── Lecture ─────────────────────────────────────────────────────────────────

export async function listBankOverview(scope: BankScope) {
  const accounts = await prisma.bankAccount.findMany({
    where: {
      companyId: scope.companyId,
      isActive: true,
      OR: [{ agencyId: null }, { agencyId: { in: scope.agencyIds } }],
    },
    include: {
      agency: { select: { code: true, name: true } },
      transactions: { orderBy: { transactionDate: "desc" }, take: 30 },
    },
    orderBy: { name: "asc" },
  });

  const agencyIds = [...new Set(accounts.map((a) => a.agencyId).filter((x): x is string => !!x))];
  const agencies = agencyIds.length
    ? await prisma.agency.findMany({ where: { id: { in: agencyIds } }, select: { id: true, code: true, name: true } })
    : [];
  const agencyName = new Map(agencies.map((a) => [a.id, a]));

  return accounts.map((a) => {
    const txs = a.transactions;
    const unreconciled = txs.filter((t) => !t.reconciled);
    const unreconciledNet = unreconciled.reduce(
      (s, t) => s + (t.type === "DEPOSIT" || t.type === "TRANSFER_IN" ? num(t.amount) : -num(t.amount)),
      0,
    );
    return {
      id: a.id,
      name: a.name,
      bankName: a.bankName,
      accountNumber: a.accountNumber,
      agencyId: a.agencyId,
      agencyLabel: a.agency ? `${a.agency.code} — ${a.agency.name}` : agencyName.get(a.agencyId ?? "") ? `${agencyName.get(a.agencyId!)!.code}` : "Siège / central",
      balance: num(a.balance),
      statementBalance: num(a.statementBalance),
      statementDate: a.statementDate,
      /** Écart relevé vs écritures (solde relevé − solde comptable). */
      gap: num(a.statementBalance) - num(a.balance),
      unreconciledCount: unreconciled.length,
      unreconciledNet,
      transactions: txs.map((t) => ({
        id: t.id,
        type: t.type,
        amount: num(t.amount),
        label: t.label,
        reference: t.reference,
        date: t.transactionDate,
        reconciled: t.reconciled,
      })),
    };
  });
}

// ─── Création de compte ──────────────────────────────────────────────────────

export async function createBankAccount(
  scope: BankScope,
  input: { name: string; bankName?: string; accountNumber?: string; agencyId?: string | null; openingBalance?: number },
) {
  const name = input.name.trim();
  if (!name) throw new Error("Le nom du compte est obligatoire.");
  const opening = Math.max(0, input.openingBalance ?? 0);

  if (input.agencyId && !scope.agencyIds.includes(input.agencyId)) {
    throw new Error("Agence hors de votre périmètre.");
  }

  return prisma.$transaction(async (tx) => {
    const account = await tx.bankAccount.create({
      data: {
        companyId: scope.companyId,
        agencyId: input.agencyId || null,
        name,
        bankName: input.bankName?.trim() || null,
        accountNumber: input.accountNumber?.trim() || null,
        balance: opening,
        statementBalance: opening,
        statementDate: new Date(),
      },
    });

    if (opening > 0) {
      const ref = await nextReference(tx, scope.companyId, "BNK", input.agencyId || null);
      await postJournalEntry(tx, {
        companyId: scope.companyId,
        journalCode: "BQ",
        reference: ref,
        label: `Apport initial — ${name}`,
        sourceType: "manual",
        sourceId: account.id,
        agencyId: input.agencyId || null,
        createdById: scope.userId,
        lines: [
          { accountCode: "521", debit: opening, agencyId: input.agencyId || null },
          { accountCode: "101", credit: opening, agencyId: input.agencyId || null },
        ],
      });
    }

    await logAudit({
        companyId: scope.companyId,
        userId: scope.userId ?? null,
        agencyId: input.agencyId || null,
        action: "create",
        entity: "bank_account",
        entityId: account.id,
        detail: `Compte bancaire « ${name} » créé${opening > 0 ? ` (solde initial ${opening} FCFA)` : ""}`,
      }, tx);
    return account;
  });
}

// ─── Modification / suppression ──────────────────────────────────────────────

async function ownedAccount(scope: BankScope, accountId: string) {
  const account = await prisma.bankAccount.findFirst({
    where: { id: accountId, companyId: scope.companyId, isActive: true },
    include: { _count: { select: { transactions: true } } },
  });
  if (!account) throw new Error("Compte bancaire introuvable.");
  if (account.agencyId && !scope.agencyIds.includes(account.agencyId)) throw new Error("Compte hors de votre périmètre.");
  return account;
}

/** Libellés du compte ; le solde ne se corrige que par une opération. */
export async function updateBankAccount(scope: BankScope, accountId: string, input: { name: string; bankName?: string; accountNumber?: string }) {
  const account = await ownedAccount(scope, accountId);
  const name = input.name.trim();
  if (!name) throw new Error("Le nom du compte est obligatoire.");
  await prisma.bankAccount.update({
    where: { id: account.id },
    data: { name, bankName: input.bankName?.trim() || null, accountNumber: input.accountNumber?.trim() || null },
  });
  await logAudit({
    companyId: scope.companyId, userId: scope.userId ?? null, agencyId: account.agencyId,
    action: "update", entity: "bank_account", entityId: account.id,
    detail: `Compte bancaire « ${account.name} » modifié → « ${name} »`,
  });
}

/**
 * Sans opération : suppression, avec contre-passation de l'apport initial.
 * Avec historique : le solde doit être nul, le compte est retiré des listes.
 */
export async function removeBankAccount(scope: BankScope, accountId: string): Promise<"deleted" | "archived"> {
  const account = await ownedAccount(scope, accountId);
  const transfers = await prisma.companySetting.findMany({ where: { companyId: scope.companyId, key: { startsWith: "cash.transfer." } }, select: { value: true } });
  const waiting = transfers.some((t) => {
    const v = t.value as { bankAccountId?: string; status?: string };
    return v.bankAccountId === account.id && v.status === "pending";
  });
  if (waiting) throw new Error("Un versement de caisse attend sa confirmation sur ce compte : traitez-le d'abord.");
  const balance = num(account.balance);
  const used = account._count.transactions > 0;
  if (used && Math.abs(balance) > 0.005) {
    throw new Error(`Solde de ${balance.toLocaleString("fr-FR")} FCFA : videz le compte (virement ou retrait) avant de le supprimer.`);
  }

  await prisma.$transaction(async (tx) => {
    if (!used && balance > 0.005) {
      await postJournalEntry(tx, {
        companyId: scope.companyId,
        journalCode: "BQ",
        label: `Annulation apport initial — ${account.name}`,
        sourceType: "manual",
        sourceId: account.id,
        agencyId: account.agencyId,
        createdById: scope.userId,
        lines: [
          { accountCode: "101", debit: balance, agencyId: account.agencyId },
          { accountCode: "521", credit: balance, agencyId: account.agencyId },
        ],
      });
    }
    if (used) await tx.bankAccount.update({ where: { id: account.id }, data: { isActive: false } });
    else await tx.bankAccount.delete({ where: { id: account.id } });
    await logAudit({
      companyId: scope.companyId, userId: scope.userId ?? null, agencyId: account.agencyId,
      action: "delete", entity: "bank_account", entityId: account.id,
      detail: `Compte bancaire « ${account.name} » ${used ? "archivé" : "supprimé"}`,
    }, tx);
  });
  return used ? "archived" : "deleted";
}

// ─── Opérations ──────────────────────────────────────────────────────────────

/** Le dépôt d'espèces n'est pas ici : il passe par le versement vérifié (585). */
export type BankOpType = "receipt" | "expense" | "withdrawal" | "transfer" | "fee";

export async function bankOperation(
  scope: BankScope,
  input: {
    type: BankOpType;
    /** Compte concerné (source pour un virement, unique sinon). */
    accountId: string;
    /** Compte cible — virement interne uniquement. */
    targetAccountId?: string;
    amount: number;
    label?: string;
    /** Compte en contrepartie : produit (entrée) ou charge (paiement). */
    counterpart?: string;
    /** Caisse ouverte qui reçoit les espèces — retrait uniquement. */
    sessionId?: string;
    transactionDate?: Date;
  },
) {
  const amount = Number(input.amount);
  if (!(amount > 0)) throw new Error("Montant invalide.");
  if (!["receipt", "expense", "withdrawal", "transfer", "fee"].includes(input.type)) throw new Error("Opération inconnue.");
  const receipt = input.type === "receipt" ? await resolveCounterpart(scope.companyId, input.counterpart ?? "", false) : null;
  if (input.type === "receipt" && !receipt) throw new Error("Choisissez la nature de l'entrée.");
  const expense = input.type === "expense" ? await resolveCounterpart(scope.companyId, input.counterpart ?? "", true) : null;
  if (input.type === "expense" && !expense) throw new Error("Choisissez la nature de la charge.");
  if (input.type === "withdrawal" && !input.sessionId) throw new Error("Choisissez la caisse ouverte qui reçoit les espèces.");

  return prisma.$transaction(async (tx) => {
    if (receipt?.code === CAPITAL_ACCOUNT) await assertCapitalContribution(tx, scope.companyId, amount);
    const account = await tx.bankAccount.findFirst({
      where: { id: input.accountId, companyId: scope.companyId, isActive: true },
    });
    if (!account) throw new Error("Compte bancaire introuvable.");
    if (account.agencyId && !scope.agencyIds.includes(account.agencyId)) {
      throw new Error("Compte hors de votre périmètre.");
    }

    const date = input.transactionDate ?? new Date();
    const baseAgency = account.agencyId;
    const ref = await nextReference(tx, scope.companyId, "BNK", baseAgency);
    const label = input.label?.trim() || null;
    let opSummary = `${input.type} de ${amount} FCFA sur « ${account.name} »`;

    if (input.type === "transfer") {
      if (!input.targetAccountId || input.targetAccountId === account.id) {
        throw new Error("Virement : compte cible requis et distinct.");
      }
      const target = await tx.bankAccount.findFirst({
        where: { id: input.targetAccountId, companyId: scope.companyId, isActive: true },
      });
      if (!target) throw new Error("Compte cible introuvable.");
      opSummary = `virement de ${amount} FCFA « ${account.name} » → « ${target.name} »`;
      if (target.agencyId && !scope.agencyIds.includes(target.agencyId)) {
        throw new Error("Compte cible hors de votre périmètre.");
      }
      if (num(account.balance) < amount) throw new Error("Solde insuffisant pour le virement.");

      await tx.bankAccount.update({ where: { id: account.id }, data: { balance: { decrement: amount } } });
      await tx.bankAccount.update({ where: { id: target.id }, data: { balance: { increment: amount } } });
      await tx.bankTransaction.createMany({
        data: [
          { accountId: account.id, type: BankTxType.TRANSFER_OUT, amount, label: label ?? `Virement vers ${target.name}`, reference: ref, transactionDate: date },
          { accountId: target.id, type: BankTxType.TRANSFER_IN, amount, label: label ?? `Virement depuis ${account.name}`, reference: ref, transactionDate: date },
        ],
      });
      await postJournalEntry(tx, {
        companyId: scope.companyId,
        journalCode: "BQ",
        entryDate: date,
        reference: ref,
        label: `Virement ${account.name} → ${target.name}`,
        sourceType: "manual",
        sourceId: account.id,
        agencyId: baseAgency,
        createdById: scope.userId,
        lines: [
          { accountCode: "521", debit: amount, agencyId: target.agencyId },
          { accountCode: "521", credit: amount, agencyId: account.agencyId },
        ],
      });
    } else {
      const debitAccount = receipt ? "521" : expense ? expense.code : await cashCode(tx, scope.companyId);
      const creditAccount = receipt ? receipt.code : "521";
      const named = receipt ?? expense;
      if (named) await ensureAccount(tx, scope.companyId, named.code, named.label);
      const txType = receipt ? BankTxType.DEPOSIT
        : input.type === "fee" ? BankTxType.FEE
        : BankTxType.WITHDRAWAL;
      const entryLabel = named ? named.label
        : input.type === "withdrawal" ? "Retrait bancaire"
        : "Frais bancaires";

      if (input.type === "fee") {
        await tx.bankAccount.update({ where: { id: account.id }, data: { balance: { decrement: amount } } });
        await postJournalEntry(tx, {
          companyId: scope.companyId,
          journalCode: "BQ",
          entryDate: date,
          reference: ref,
          label: `${entryLabel} — ${account.name}${label ? ` : ${label}` : ""}`,
          sourceType: "manual",
          sourceId: account.id,
          agencyId: baseAgency,
          createdById: scope.userId,
          lines: [
            { accountCode: "631", debit: amount, agencyId: baseAgency },
            { accountCode: "521", credit: amount, agencyId: baseAgency },
          ],
        });
      } else {
        const delta = receipt ? amount : -amount;
        if (delta < 0 && num(account.balance) < amount) throw new Error("Solde insuffisant sur ce compte.");
        let entryAgency = baseAgency;
        if (input.type === "withdrawal") {
          // Les espèces retirées entrent dans la caisse ouverte choisie.
          const { session } = await openSession(tx, input.sessionId!, scope.agencyIds);
          entryAgency = session.register.agencyId;
          await tx.cashMovement.create({
            data: { sessionId: session.id, direction: "IN", amount, reason: `Retrait ${account.name}${label ? ` — ${label}` : ""}`.slice(0, 190), reference: ref, createdById: scope.userId ?? null },
          });
        }
        await tx.bankAccount.update({ where: { id: account.id }, data: { balance: { increment: delta } } });
        await postJournalEntry(tx, {
          companyId: scope.companyId,
          journalCode: "BQ",
          entryDate: date,
          reference: ref,
          label: `${entryLabel} — ${account.name}${label ? ` : ${label}` : ""}`,
          sourceType: "manual",
          sourceId: account.id,
          agencyId: baseAgency,
          createdById: scope.userId,
          lines: [
            { accountCode: debitAccount, debit: amount, agencyId: entryAgency },
            { accountCode: creditAccount, credit: amount, agencyId: baseAgency },
          ],
        });
      }

      await tx.bankTransaction.create({
        data: {
          accountId: account.id,
          type: txType,
          amount,
          label: label ?? named?.label ?? null,
          reference: ref,
          transactionDate: date,
        },
      });
    }

    await logAudit({
        companyId: scope.companyId,
        userId: scope.userId ?? null,
        agencyId: baseAgency,
        action: "create",
        entity: "bank_transaction",
        entityId: ref,
        detail: opSummary,
      }, tx);

    await notify({
      companyId: scope.companyId,
      audience: baseAgency ? `agency:${baseAgency}` : null,
      type: "info",
      title: `Opération bancaire ${ref}`,
      body: `${input.type} — ${amount.toLocaleString("fr-FR")} FCFA sur ${account.name}`,
      href: "/banque",
    }, tx);

    return ref;
  });
}

// ─── Relevé & rapprochement ──────────────────────────────────────────────────

export async function setStatementBalance(
  scope: BankScope,
  accountId: string,
  balance: number,
  date?: Date,
) {
  const account = await prisma.bankAccount.findFirst({
    where: { id: accountId, companyId: scope.companyId },
  });
  if (!account) throw new Error("Compte introuvable.");
  if (account.agencyId && !scope.agencyIds.includes(account.agencyId)) {
    throw new Error("Compte hors de votre périmètre.");
  }
  const gap = balance - num(account.balance);
  await prisma.bankAccount.update({
    where: { id: accountId },
    data: { statementBalance: balance, statementDate: date ?? new Date() },
  });
  await logAudit({
    companyId: scope.companyId,
    userId: scope.userId ?? null,
    agencyId: account.agencyId,
    action: "update",
    entity: "bank_account",
    entityId: accountId,
    detail: `Relevé bancaire « ${account.name} » : solde ${balance} FCFA (écart ${gap > 0 ? "+" : ""}${Math.round(gap)})`,
  });
  return gap;
}

export async function setTransactionReconciled(scope: BankScope, transactionId: string, reconciled: boolean) {
  const txRow = await prisma.bankTransaction.findFirst({
    where: { id: transactionId, account: { companyId: scope.companyId } },
    include: { account: true },
  });
  if (!txRow) throw new Error("Transaction introuvable.");
  if (txRow.account.agencyId && !scope.agencyIds.includes(txRow.account.agencyId)) {
    throw new Error("Transaction hors de votre périmètre.");
  }
  await prisma.bankTransaction.update({ where: { id: transactionId }, data: { reconciled } });
  await logAudit({
    companyId: scope.companyId,
    userId: scope.userId ?? null,
    agencyId: txRow.account.agencyId,
    action: "update",
    entity: "bank_transaction",
    entityId: transactionId,
    detail: `Transaction ${txRow.reference ?? txRow.id} ${reconciled ? "pointée" : "dépointée"} (${txRow.type} ${num(txRow.amount)} FCFA)`,
  });
}
