// Transferts de fonds (SYSCOHADA : 585 « Virements de fonds »).
//
// Un transfert a toujours une caisse d'origine et une destination.
// Depuis une caisse de facturation : le coffre ou une autre caisse créée dans le
// paramétrage, sortie et entrée passées ensemble (585 / 571 puis 571 / 585).
// Vers une banque, ou du coffre vers une caisse : la somme reste « en route » au
// 585 tant que la réception n'est pas confirmée.
//
// Suivi dans company_settings (clés `cash.transfer.<id>`), sans migration.

import { randomUUID } from "node:crypto";
import { BankTxType, Prisma, SessionStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { lockRow } from "@/lib/row-lock";
import { logAudit } from "@/lib/audit";
import { notify } from "@/lib/notifications";
import { postJournalEntry } from "@/lib/accounting";
import { ensureAccount } from "@/lib/cash";
import { COFFRE_CODE, ensureCoffre, notCoffre, type Coffre } from "@/lib/coffre";

const PREFIX = "cash.transfer.";
const round = (n: number) => Math.round(n * 100) / 100;

export type TransferDestination = "bank" | "head_office" | "agency" | "register";

export interface CashTransfer {
  id: string;
  reference: string;
  destination: TransferDestination;
  /** Agence destinataire quand `destination` vaut "agency". */
  targetAgencyId?: string | null;
  targetAgencyName?: string | null;
  /** Caisse de destination (transfert vers une caisse autre que le coffre). */
  targetRegisterId?: string | null;
  targetRegisterName?: string | null;
  bankAccountId: string | null;
  bankName: string | null;
  amount: number;
  slip: string | null;
  agencyId: string;
  sessionId: string;
  register: string;
  createdAt: string;
  createdByName: string;
  status: "pending" | "verified" | "cancelled";
  checkedAt: string | null;
  checkedByName: string | null;
}

export interface TransferScope {
  companyId: string;
  agencyIds: string[];
  userId?: string | null;
  userName: string;
  /** Sans droit comptable ni banque : ne peut que recevoir les envois faits à son agence. */
  cashierOnly?: boolean;
  /** Utilisateur autorisé à sortir de l'argent de la caisse coffre. */
  coffre?: boolean;
  /** Toutes les agences de l'utilisateur (le coffre peut être hors de l'agence de travail). */
  allAgencyIds?: string[];
}

export async function listCashTransfers(companyId: string, agencyIds: string[]): Promise<CashTransfer[]> {
  const rows = await prisma.companySetting.findMany({ where: { companyId, key: { startsWith: PREFIX } }, select: { value: true } });
  return rows
    .map((r) => r.value as unknown as CashTransfer)
    // L'agence destinataire voit aussi les envois qui lui sont faits.
    .filter((t) => agencyIds.includes(t.agencyId) || (!!t.targetAgencyId && agencyIds.includes(t.targetAgencyId)))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** Références des versements vers la caisse coffre (et de leurs annulations) : hors brouillard. */
export async function safeTransferReferences(companyId: string): Promise<Set<string>> {
  const rows = await prisma.companySetting.findMany({ where: { companyId, key: { startsWith: PREFIX } }, select: { value: true } });
  return new Set(rows.map((r) => r.value as unknown as CashTransfer).filter((t) => t.destination === "head_office").map((t) => t.reference));
}

/**
 * Références des transferts qui ne font ni entrer ni sortir d'espèces de
 * l'entreprise : de caisse à caisse (coffre compris) et transferts annulés.
 */
export async function internalTransferReferences(companyId: string): Promise<Set<string>> {
  const rows = await prisma.companySetting.findMany({ where: { companyId, key: { startsWith: PREFIX } }, select: { value: true } });
  return new Set(rows.map((r) => r.value as unknown as CashTransfer).filter((t) => t.destination !== "bank" || t.status === "cancelled").map((t) => t.reference));
}

export async function listDestinationBanks(companyId: string) {
  return prisma.bankAccount.findMany({ where: { companyId, isActive: true }, select: { id: true, name: true, bankName: true }, orderBy: { name: "asc" } });
}

/** Agences pouvant recevoir des espèces (les dépôts n'ont pas de caisse). */
export async function listDestinationAgencies(companyId: string) {
  return prisma.agency.findMany({ where: { companyId, isActive: true, type: { not: "DEPOT" } }, select: { id: true, name: true }, orderBy: { name: "asc" } });
}

/** Caisses de l'entreprise pouvant recevoir des fonds (coffre exclu). */
export async function listDestinationRegisters(companyId: string) {
  const rows = await prisma.cashRegister.findMany({
    where: { isActive: true, ...notCoffre, agency: { companyId, isActive: true } },
    select: { id: true, name: true, agencyId: true, agency: { select: { name: true } }, sessions: { where: { status: SessionStatus.OPEN }, select: { id: true }, take: 1 } },
    orderBy: [{ agency: { name: "asc" } }, { code: "asc" }],
  });
  return rows.map((r) => ({ id: r.id, name: r.name, agencyId: r.agencyId, agencyName: r.agency.name, isOpen: r.sessions.length > 0 }));
}

/** Caisses d'origine possibles : toutes celles des agences autorisées, ouvertes ou non (coffre exclu). */
export async function listOriginRegisters(companyId: string, agencyIds: string[]) {
  const rows = await prisma.cashRegister.findMany({
    where: { isActive: true, ...notCoffre, agencyId: { in: agencyIds }, agency: { companyId, isActive: true } },
    select: {
      id: true, name: true, agencyId: true, agency: { select: { name: true } },
      sessions: { where: { status: SessionStatus.OPEN }, orderBy: { openedAt: "desc" }, take: 1, select: { id: true, openingAmount: true, movements: { select: { direction: true, amount: true } } } },
    },
    orderBy: [{ agency: { name: "asc" } }, { code: "asc" }],
  });
  return rows.map((r) => {
    const open = r.sessions[0];
    const balance = open ? open.movements.reduce((t, m) => t + (m.direction === "IN" ? 1 : -1) * Number(m.amount), Number(open.openingAmount)) : 0;
    return { id: r.id, name: r.name, agencyId: r.agencyId, agencyName: r.agency.name, sessionId: open?.id ?? "", balance: round(balance) };
  });
}

/** Écritures SYSCOHADA (comptes débités / crédités) des transferts demandés. */
export async function transferEntries(companyId: string, ids: string[]) {
  const rows = ids.length ? await prisma.journalEntry.findMany({
    where: { companyId, sourceType: "cash_transfer", sourceId: { in: ids } },
    include: { lines: { include: { account: { select: { code: true } } } } },
    orderBy: { createdAt: "asc" },
  }) : [];
  const out: Record<string, { id: string; debit: string; credit: string }[]> = {};
  for (const e of rows) {
    const codes = (side: "debit" | "credit") => e.lines.filter((l) => Number(l[side]) > 0).map((l) => l.account.code).join(", ");
    (out[e.sourceId!] ??= []).push({ id: e.id, debit: codes("debit"), credit: codes("credit") });
  }
  return out;
}

export async function cashCode(tx: Prisma.TransactionClient, companyId: string): Promise<string> {
  const s = await tx.companySetting.findFirst({ where: { companyId, key: "account.sales.cash" }, select: { value: true } });
  return typeof s?.value === "string" && s.value.trim() ? s.value.trim() : "571";
}

export async function openSession(tx: Prisma.TransactionClient, sessionId: string, agencyIds: string[]) {
  const session = await tx.cashSession.findFirst({
    where: { id: sessionId },
    include: { register: true, movements: { select: { direction: true, amount: true } } },
  });
  if (!session || !agencyIds.includes(session.register.agencyId)) throw new Error("Caisse introuvable dans votre périmètre.");
  if (session.status !== SessionStatus.OPEN) throw new Error("Session déjà clôturée.");
  const balance = session.movements.reduce((s, m) => s + (m.direction === "IN" ? 1 : -1) * Number(m.amount), Number(session.openingAmount));
  return { session, balance };
}

/** Étape 1 — la caissière sort l'argent : 585 / 571. */
export async function declareCashTransfer(
  scope: TransferScope,
  input: { sessionId: string; destination: TransferDestination; bankAccountId?: string; targetAgencyId?: string; targetRegisterId?: string; amount: number },
) {
  const amount = round(Number(input.amount));
  if (!(amount > 0)) throw new Error("Montant invalide.");
  if (!["bank", "head_office", "agency"].includes(input.destination)) throw new Error("Destination invalide.");

  // Résolu hors transaction : le coffre est créé à la première utilisation.
  const coffre = input.destination === "head_office" ? await ensureCoffre(scope.companyId, scope.userId) : undefined;

  return prisma.$transaction(async (tx) => {
    await lockRow(tx, "cash_sessions", input.sessionId);
    const { session, balance } = await openSession(tx, input.sessionId, scope.agencyIds);
    const fromCoffre = session.register.code === COFFRE_CODE;
    if (fromCoffre && !scope.coffre) throw new Error("Les sorties du coffre se font dans Trésorerie → Caisse coffre.");
    if (!fromCoffre && input.destination === "agency") throw new Error("Choisissez la caisse coffre, une caisse ou une banque.");
    if (amount > balance + 0.005) throw new Error(`Montant supérieur au solde de la caisse (${round(balance)} FCFA).`);
    return createTransfer(tx, scope, session, { ...input, amount, coffre });
  }, { timeout: 20000 });
}

/** N° de bordereau : BRD-<année>-00001, un compteur par entreprise et par année. */
async function nextSlip(tx: Prisma.TransactionClient, companyId: string): Promise<string> {
  const year = new Date().getFullYear();
  // L'incrément verrouille la ligne : deux transferts simultanés ne partagent pas un numéro.
  const counter = await tx.companySetting.upsert({
    where: { companyId_key: { companyId, key: `cash.slip_counter.${year}` } },
    create: { companyId, key: `cash.slip_counter.${year}`, value: {} },
    update: { version: { increment: 1 } },
  });
  return `BRD-${year}-${String(counter.version).padStart(5, "0")}`;
}

/** Sortie de caisse + écriture 585 / 571 + suivi du versement (dans la transaction appelante). */
export async function createTransfer(
  tx: Prisma.TransactionClient,
  scope: TransferScope,
  session: { id: string; register: { name: string; agencyId: string; code?: string } },
  input: {
    destination: TransferDestination; bankAccountId?: string; targetAgencyId?: string; targetRegisterId?: string; amount: number;
    /** Vers le coffre : l'argent y entre tout de suite, sans réception à confirmer. */
    coffre?: Coffre;
    /** Versement fait par la clôture de la caisse. */
    closing?: boolean;
  },
) {
    const amount = round(Number(input.amount));
    const bank = input.destination === "bank"
      ? await tx.bankAccount.findFirst({ where: { id: input.bankAccountId ?? "", companyId: scope.companyId, isActive: true } })
      : null;
    if (input.destination === "bank" && !bank) throw new Error("Choisissez le compte bancaire.");

    // Caisse de destination : transfert direct, ou envoi du coffre à confirmer.
    const toRegister = input.destination === "register" || (input.destination === "agency" && input.targetRegisterId)
      ? await tx.cashRegister.findFirst({
          where: { id: input.targetRegisterId ?? "", isActive: true, ...notCoffre, agency: { companyId: scope.companyId } },
          select: { id: true, name: true, agency: { select: { id: true, name: true } }, sessions: { where: { status: SessionStatus.OPEN }, orderBy: { openedAt: "desc" }, select: { id: true }, take: 1 } },
        })
      : null;
    if ((input.destination === "register" || input.targetRegisterId) && !toRegister) throw new Error("Choisissez la caisse de destination.");

    const target = toRegister?.agency ?? (input.destination === "agency"
      ? await tx.agency.findFirst({ where: { id: input.targetAgencyId ?? "", companyId: scope.companyId, isActive: true, type: { not: "DEPOT" } }, select: { id: true, name: true } })
      : null);
    if (input.destination === "agency" && !target) throw new Error("Choisissez la caisse de destination.");
    const fromCoffre = session.register.code === COFFRE_CODE;
    if (fromCoffre && input.destination === "head_office") throw new Error("Cet argent est déjà dans la caisse coffre.");
    // Le coffre peut aussi alimenter les caisses de l'agence qui l'héberge.
    if (input.destination === "agency" && !fromCoffre && target?.id === session.register.agencyId) throw new Error("Choisissez une autre agence que celle de la caisse.");

    const id = randomUUID();
    const reference = `VF-${new Date().getFullYear()}-${id.slice(0, 6).toUpperCase()}`;
    const agencyId = session.register.agencyId;
    const where = bank ? `banque ${bank.name}` : toRegister ? `caisse ${toRegister.name} (${toRegister.agency.name})` : target ? `agence ${target.name}` : "caisse coffre";
    await tx.cashMovement.create({
      data: { sessionId: session.id, direction: "OUT", amount, reason: `Versement ${where}`, reference, createdById: scope.userId ?? null },
    });
    await ensureAccount(tx, scope.companyId, "585", "Virements de fonds");
    await postJournalEntry(tx, {
      companyId: scope.companyId,
      journalCode: "CA",
      reference,
      label: `Versement ${where} — ${session.register.name}`.slice(0, 190),
      sourceType: "cash_transfer",
      sourceId: id,
      agencyId,
      createdById: scope.userId ?? null,
      lines: [
        { accountCode: "585", debit: amount, agencyId },
        { accountCode: await cashCode(tx, scope.companyId), credit: amount, agencyId },
      ],
    });
    let auto: { sessionId: string; agencyId: string } | null = input.destination === "head_office" ? input.coffre ?? null : null;
    if (input.destination === "register" && toRegister) {
      const open = toRegister.sessions[0];
      if (!open) throw new Error(`La caisse ${toRegister.name} est fermée : ouvrez sa session avant de lui transférer des fonds.`);
      if (open.id === session.id) throw new Error("La caisse de destination doit être différente de la caisse d'origine.");
      await lockRow(tx, "cash_sessions", open.id);
      const still = await tx.cashSession.findFirst({ where: { id: open.id, status: SessionStatus.OPEN }, select: { id: true } });
      if (!still) throw new Error("La caisse de destination vient d'être clôturée.");
      auto = { sessionId: open.id, agencyId: toRegister.agency.id };
    }
    if (auto) {
      await tx.cashMovement.create({
        data: { sessionId: auto.sessionId, direction: "IN", amount, reason: `${input.closing ? "Recette de clôture" : "Versement de"} ${session.register.name}`.slice(0, 190), reference, createdById: scope.userId ?? null },
      });
      await postJournalEntry(tx, {
        companyId: scope.companyId,
        journalCode: "CA",
        reference,
        label: `${toRegister ? `Réception ${toRegister.name}` : "Réception au coffre"} ${reference} — ${session.register.name}`.slice(0, 190),
        sourceType: "cash_transfer",
        sourceId: id,
        agencyId: auto.agencyId,
        createdById: scope.userId ?? null,
        lines: [
          { accountCode: await cashCode(tx, scope.companyId), debit: amount, agencyId: auto.agencyId },
          { accountCode: "585", credit: amount, agencyId },
        ],
      });
    }
    const transfer: CashTransfer = {
      id, reference, destination: input.destination, bankAccountId: bank?.id ?? null, bankName: bank?.name ?? null,
      targetAgencyId: target?.id ?? null, targetAgencyName: target?.name ?? null,
      targetRegisterId: toRegister?.id ?? null, targetRegisterName: toRegister?.name ?? null,
      amount, slip: await nextSlip(tx, scope.companyId), agencyId, sessionId: session.id, register: session.register.name,
      createdAt: new Date().toISOString(), createdByName: scope.userName,
      status: auto ? "verified" : "pending",
      checkedAt: auto ? new Date().toISOString() : null,
      checkedByName: auto ? (input.closing ? "Automatique à la clôture" : "Entrée directe") : null,
    };
    await tx.companySetting.create({ data: { companyId: scope.companyId, key: PREFIX + id, value: transfer as unknown as Prisma.InputJsonValue } });
    await logAudit({
      companyId: scope.companyId, userId: scope.userId ?? null, agencyId, action: "create", entity: "cash_transfer", entityId: id,
      detail: `Versement ${reference} — ${amount} FCFA vers ${where}`,
    }, tx);
    await notify({
      companyId: scope.companyId, audience: `agency:${agencyId}`, type: "info",
      title: auto ? `${input.closing ? "Recette" : "Versement"} ${reference} reçu : ${where}` : `Versement ${reference} à vérifier`,
      body: `${amount.toLocaleString("fr-FR")} FCFA vers ${where} — ${session.register.name}`,
      href: auto ? "/caisses" : "/caisses/decaissement?type=versement",
    }, tx);
    if (target && !auto) {
      await notify({
        companyId: scope.companyId, audience: `agency:${target.id}`, type: "info",
        title: `Versement ${reference} à recevoir`,
        body: `${amount.toLocaleString("fr-FR")} FCFA envoyés par ${session.register.name}`,
        href: "/caisses/decaissement?type=versement",
      }, tx);
    }
    return transfer;
}

async function pendingTransfer(tx: Prisma.TransactionClient, scope: TransferScope, id: string, allowInSafe = false) {
  const row = await tx.companySetting.findFirst({ where: { companyId: scope.companyId, key: PREFIX + id } });
  const transfer = row?.value as unknown as CashTransfer | undefined;
  const visible = !!transfer && (scope.agencyIds.includes(transfer.agencyId) || (!!transfer.targetAgencyId && scope.agencyIds.includes(transfer.targetAgencyId)));
  if (!row || !transfer || !visible) throw new Error("Versement introuvable.");
  // Entrées directes (coffre ou caisse) : annulables après coup.
  const inSafe = transfer.status === "verified" && (transfer.destination === "head_office" || transfer.destination === "register");
  if (transfer.status !== "pending" && !(allowInSafe && inSafe)) throw new Error("Ce versement est déjà traité.");
  // Verrou : la version doit être inchangée (pas de double validation).
  const locked = await tx.companySetting.updateMany({ where: { id: row.id, version: row.version }, data: { version: { increment: 1 } } });
  if (locked.count !== 1) throw new Error("Ce versement vient d'être traité.");
  return { row, transfer };
}

/** Étape 2 — le comptable confirme la réception : 521 ou 571 caisse coffre / 585. */
export async function verifyCashTransfer(scope: TransferScope, input: { id: string; receivingSessionId?: string }) {
  // Les recettes envoyées « à la caisse coffre » entrent toujours dans le coffre.
  const peek = await prisma.companySetting.findFirst({ where: { companyId: scope.companyId, key: PREFIX + input.id }, select: { value: true } });
  const coffre = (peek?.value as unknown as CashTransfer | undefined)?.destination === "head_office"
    ? await ensureCoffre(scope.companyId, scope.userId) : null;
  if (coffre && !(scope.allAgencyIds ?? scope.agencyIds).includes(coffre.agencyId)) {
    throw new Error("La réception au coffre est réservée à la comptabilité ou à la trésorerie du siège.");
  }
  return prisma.$transaction(async (tx) => {
    const { row, transfer } = await pendingTransfer(tx, scope, input.id);
    const { amount, reference } = transfer;
    if (scope.cashierOnly) {
      if (transfer.destination !== "agency" || !transfer.targetAgencyId || !scope.agencyIds.includes(transfer.targetAgencyId)) {
        throw new Error("Vous ne pouvez confirmer que les envois faits à votre agence.");
      }
      if (transfer.createdByName === scope.userName) throw new Error("La réception doit être confirmée par une autre personne que l'expéditeur.");
    }
    let agencyId: string = transfer.agencyId;
    let debitCode = "521";
    if (transfer.destination === "bank") {
      const bank = await tx.bankAccount.findFirst({ where: { id: transfer.bankAccountId ?? "", companyId: scope.companyId } });
      if (!bank) throw new Error("Compte bancaire introuvable.");
      agencyId = bank.agencyId ?? transfer.agencyId;
      await tx.bankAccount.update({ where: { id: bank.id }, data: { balance: { increment: amount } } });
      await tx.bankTransaction.create({
        data: { accountId: bank.id, type: BankTxType.DEPOSIT, amount, label: `Versement caisse ${transfer.register}${transfer.slip ? ` — bordereau ${transfer.slip}` : ""}`, reference, transactionDate: new Date() },
      });
    } else {
      debitCode = await cashCode(tx, scope.companyId);
      // La caisse de destination choisie à l'envoi s'impose à la réception.
      const chosen = transfer.targetRegisterId
        ? await tx.cashSession.findFirst({ where: { registerId: transfer.targetRegisterId, status: SessionStatus.OPEN }, orderBy: { openedAt: "desc" }, select: { id: true } })
        : null;
      if (transfer.targetRegisterId && !chosen) throw new Error(`Ouvrez la session de la caisse ${transfer.targetRegisterName ?? "de destination"} avant de confirmer.`);
      const receivingId = coffre ? coffre.sessionId : chosen?.id ?? input.receivingSessionId;
      if (!receivingId) throw new Error("Choisissez la caisse qui reçoit (ouvrez sa session au besoin).");
      {
        if (receivingId === transfer.sessionId) throw new Error("La caisse qui reçoit doit être différente de la caisse d'origine.");
        const { session } = await openSession(tx, receivingId, coffre ? [coffre.agencyId] : scope.agencyIds);
        if (!coffre && session.register.code === COFFRE_CODE) throw new Error("Choisissez une caisse de l'agence destinataire.");
        if (transfer.destination === "agency" && session.register.agencyId !== transfer.targetAgencyId) {
          throw new Error(`La réception doit se faire dans une caisse de l'agence ${transfer.targetAgencyName ?? "destinataire"}.`);
        }
        agencyId = session.register.agencyId;
        await tx.cashMovement.create({
          data: { sessionId: session.id, direction: "IN", amount, reason: `Réception versement ${transfer.register}`, reference, createdById: scope.userId ?? null },
        });
      }
    }
    await postJournalEntry(tx, {
      companyId: scope.companyId,
      journalCode: transfer.destination === "bank" ? "BQ" : "CA",
      reference,
      label: `Réception versement ${reference} — ${transfer.register}`.slice(0, 190),
      sourceType: "cash_transfer",
      sourceId: transfer.id,
      agencyId,
      createdById: scope.userId ?? null,
      lines: [
        { accountCode: debitCode, debit: amount, agencyId },
        { accountCode: "585", credit: amount, agencyId: transfer.agencyId },
      ],
    });
    const next: CashTransfer = { ...transfer, status: "verified", checkedAt: new Date().toISOString(), checkedByName: scope.userName };
    await tx.companySetting.update({ where: { id: row.id }, data: { value: next as unknown as Prisma.InputJsonValue } });
    await logAudit({
      companyId: scope.companyId, userId: scope.userId ?? null, agencyId, action: "validate", entity: "cash_transfer", entityId: transfer.id,
      detail: `Versement ${reference} vérifié — ${amount} FCFA`,
    }, tx);
    return next;
  });
}

/** Saisie erronée : l'argent revient dans la caisse d'origine, encore ouverte. */
export async function cancelCashTransfer(scope: TransferScope, id: string) {
  return prisma.$transaction(async (tx) => {
    const { row, transfer } = await pendingTransfer(tx, scope, id, true);
    if (!scope.agencyIds.includes(transfer.agencyId)) throw new Error("Seule l'agence d'origine peut annuler ce versement.");
    const { session } = await openSession(tx, transfer.sessionId, scope.agencyIds).catch(() => {
      throw new Error("La caisse d'origine est clôturée : corrigez par une écriture (Comptabilité → Saisie).");
    });
    await tx.cashMovement.create({
      data: { sessionId: session.id, direction: "IN", amount: transfer.amount, reason: `Annulation versement ${transfer.reference}`, reference: transfer.reference, createdById: scope.userId ?? null },
    });
    // Déjà entré à destination : la somme en ressort et revient à la caisse d'origine.
    let creditCode = "585";
    let creditAgencyId = transfer.agencyId;
    if (transfer.status === "verified") {
      const received = await tx.cashMovement.findFirst({
        where: { reference: transfer.reference, direction: "IN", sessionId: { not: transfer.sessionId }, session: { register: { agency: { companyId: scope.companyId } } } },
        select: { sessionId: true, session: { select: { register: { select: { agencyId: true } } } } },
      });
      if (!received) throw new Error("Réception introuvable : corrigez par une écriture (Comptabilité → Saisie).");
      creditAgencyId = received.session.register.agencyId;
      await lockRow(tx, "cash_sessions", received.sessionId);
      const safe = await openSession(tx, received.sessionId, [creditAgencyId]).catch(() => {
        throw new Error("La caisse de destination est clôturée : corrigez par une écriture (Comptabilité → Saisie).");
      });
      if (transfer.amount > safe.balance + 0.005) throw new Error(`La caisse de destination n'a plus assez d'espèces (${round(safe.balance)} FCFA).`);
      await tx.cashMovement.create({
        data: { sessionId: received.sessionId, direction: "OUT", amount: transfer.amount, reason: `Annulation versement ${transfer.reference}`, reference: transfer.reference, createdById: scope.userId ?? null },
      });
      creditCode = await cashCode(tx, scope.companyId);
    }
    await postJournalEntry(tx, {
      companyId: scope.companyId,
      journalCode: "CA",
      reference: transfer.reference,
      label: `Annulation versement ${transfer.reference}`,
      sourceType: "cash_transfer",
      sourceId: transfer.id,
      agencyId: transfer.agencyId,
      createdById: scope.userId ?? null,
      lines: [
        { accountCode: await cashCode(tx, scope.companyId), debit: transfer.amount, agencyId: transfer.agencyId },
        { accountCode: creditCode, credit: transfer.amount, agencyId: creditAgencyId },
      ],
    });
    const next: CashTransfer = { ...transfer, status: "cancelled", checkedAt: new Date().toISOString(), checkedByName: scope.userName };
    await tx.companySetting.update({ where: { id: row.id }, data: { value: next as unknown as Prisma.InputJsonValue } });
    await logAudit({
      companyId: scope.companyId, userId: scope.userId ?? null, agencyId: transfer.agencyId, action: "update", entity: "cash_transfer", entityId: transfer.id,
      detail: `Versement ${transfer.reference} annulé`,
    }, tx);
    return next;
  });
}
