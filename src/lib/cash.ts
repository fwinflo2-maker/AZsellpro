import { isGodReadOnly } from "@/lib/god-readonly";
import { Prisma, SessionStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { lockRow } from "@/lib/row-lock";
import { notify } from "@/lib/notifications";
import { logAudit } from "@/lib/audit";
import { postJournalEntry } from "@/lib/accounting";
import { cleanParty, partyKey, resolveCounterpart } from "@/lib/cash-accounts";
import { CAPITAL_ACCOUNT, assertCapitalContribution } from "@/lib/capital";
import { COFFRE_CODE, ensureCoffre, notCoffre, type Coffre } from "@/lib/coffre";

export interface CashContext {
  companyId: string;
  agencyId: string;
  userId?: string | null;
}

export const PAYMENT_METHOD_LABEL: Record<string, string> = {
  cash: "Espèces",
  bank: "Banque",
  mobile_money: "Mobile Money",
  check: "Chèque",
  avoir: "Avoir",
};

async function findOpenSession(tx: Prisma.TransactionClient, registerId: string) {
  return tx.cashSession.findFirst({
    where: { registerId, status: SessionStatus.OPEN },
    orderBy: { openedAt: "desc" },
  });
}

/** Règle : aucune transaction de caisse sans session ouverte sur l'agence. */
export async function assertOpenCashSession(db: Prisma.TransactionClient | typeof prisma, agencyId: string) {
  const session = await db.cashSession.findFirst({
    where: { status: SessionStatus.OPEN, register: { agencyId, isActive: true, ...notCoffre } },
    select: { id: true },
  });
  if (!session) throw new Error("Aucune caisse ouverte : ouvrez une session de caisse avant toute transaction (Caisses → Sessions).");
  return session;
}

// ─── Ouverture de session ───────────────────────────────────────────────────

export async function openCashSession(
  ctx: CashContext,
  input: { registerId: string; openingAmount: number },
) {
  if (!(input.openingAmount >= 0)) throw new Error("Fond de caisse invalide.");
  // Le fond vient de la caisse coffre, où partent toutes les recettes à la clôture.
  const coffre = input.openingAmount > 0.005 ? await ensureCoffre(ctx.companyId, ctx.userId) : null;

  return prisma.$transaction(async (tx) => {
    const register = await tx.cashRegister.findFirst({
      where: { id: input.registerId, agencyId: ctx.agencyId, isActive: true, ...notCoffre },
      include: { agency: true },
    });
    if (!register) throw new Error("Caisse introuvable pour cette agence.");

    const existing = await findOpenSession(tx, register.id);
    if (existing) throw new Error("Une session est déjà ouverte sur cette caisse.");

    const session = await tx.cashSession.create({
      data: {
        registerId: register.id,
        openedById: ctx.userId!,
        openingAmount: input.openingAmount,
        status: SessionStatus.OPEN,
      },
    });
    if (coffre) await postOpeningFloat(tx, ctx, coffre, { sessionId: session.id, register: register.name, amount: input.openingAmount });
    await logAudit({
        companyId: ctx.companyId,
        userId: ctx.userId ?? null,
        agencyId: ctx.agencyId,
        action: "create",
        entity: "cash_session",
        entityId: session.id,
        detail: `Session caisse ouverte — ${register.name} — fond ${input.openingAmount} FCFA`,
      }, tx);
    return session;
  });
}

/**
 * Écriture du fond d'ouverture : la part couverte par le coffre en sort (571 / 571,
 * d'une agence à l'autre) ; le reste, pas encore en comptabilité, va au compte
 * d'attente (571 / 471) à régulariser. Le fond lui-même reste porté par la session.
 */
async function postOpeningFloat(
  tx: Prisma.TransactionClient, ctx: CashContext, coffre: Coffre,
  input: { sessionId: string; register: string; amount: number },
) {
  await lockRow(tx, "cash_sessions", coffre.sessionId);
  const safe = await tx.cashSession.findUniqueOrThrow({
    where: { id: coffre.sessionId },
    select: { openingAmount: true, movements: { select: { direction: true, amount: true } } },
  });
  const held = safe.movements.reduce((s, m) => s + (m.direction === "IN" ? 1 : -1) * Number(m.amount), Number(safe.openingAmount));
  const fromSafe = Math.round(Math.min(input.amount, Math.max(0, held)) * 100) / 100;
  const outside = Math.round((input.amount - fromSafe) * 100) / 100;
  const setting = await tx.companySetting.findFirst({ where: { companyId: ctx.companyId, key: "account.sales.cash" }, select: { value: true } });
  const cashCode = typeof setting?.value === "string" && setting.value.trim() ? setting.value.trim() : "571";
  if (fromSafe > 0) {
    await tx.cashMovement.create({
      data: { sessionId: coffre.sessionId, direction: "OUT", amount: fromSafe, reason: `Fond de caisse ${input.register}`.slice(0, 190), createdById: ctx.userId ?? null },
    });
  }
  if (outside > 0) await ensureAccount(tx, ctx.companyId, "471", "Comptes d'attente");
  await postJournalEntry(tx, {
    companyId: ctx.companyId,
    journalCode: "CA",
    label: `Fond de caisse à l'ouverture — ${input.register}`.slice(0, 190),
    sourceType: "cash_opening",
    sourceId: input.sessionId,
    agencyId: ctx.agencyId,
    createdById: ctx.userId ?? null,
    lines: [
      { accountCode: cashCode, debit: input.amount, agencyId: ctx.agencyId },
      ...(fromSafe > 0 ? [{ accountCode: cashCode, credit: fromSafe, agencyId: coffre.agencyId }] : []),
      ...(outside > 0 ? [{ accountCode: "471", credit: outside, agencyId: ctx.agencyId }] : []),
    ],
  });
}

/** Crée le compte s'il manque au plan de l'entreprise. */
export async function ensureAccount(tx: Prisma.TransactionClient, companyId: string, code: string, label: string) {
  const exists = await tx.account.findFirst({ where: { companyId, code }, select: { id: true } });
  if (exists) return;
  const parent = await tx.account.findFirst({
    where: { companyId, code: { in: [code.slice(0, 3), code.slice(0, 2)] } },
    orderBy: { code: "desc" },
    select: { id: true },
  });
  await tx.account.create({ data: { companyId, code, label, class: Number(code[0]), parentId: parent?.id ?? null } });
}

/**
 * Écriture d'un mouvement de caisse : sortie = débit du compte / crédit caisse,
 * entrée = débit caisse / crédit du compte.
 */
async function postCashEntry(
  tx: Prisma.TransactionClient, ctx: CashContext,
  input: { direction: "IN" | "OUT"; account: { code: string; label: string }; amount: number; label: string; sourceType: string; sourceId: string },
) {
  await ensureAccount(tx, ctx.companyId, input.account.code, input.account.label);
  const setting = await tx.companySetting.findFirst({ where: { companyId: ctx.companyId, key: "account.sales.cash" }, select: { value: true } });
  const cashCode = typeof setting?.value === "string" && setting.value.trim() ? setting.value.trim() : "571";
  const out = input.direction === "OUT";
  await postJournalEntry(tx, {
    companyId: ctx.companyId,
    journalCode: "CA",
    label: input.label.slice(0, 190),
    sourceType: input.sourceType,
    sourceId: input.sourceId,
    agencyId: ctx.agencyId,
    createdById: ctx.userId ?? null,
    lines: [
      { accountCode: out ? input.account.code : cashCode, debit: input.amount },
      { accountCode: out ? cashCode : input.account.code, credit: input.amount },
    ],
  });
}

// ─── Mouvement de caisse (décaissement autorisé, entrée manuelle) ───────────

export async function addCashMovement(
  ctx: CashContext,
  input: {
    sessionId: string;
    direction: "IN" | "OUT";
    amount: number;
    reason?: string;
    reference?: string;
    /** Compte SYSCOHADA choisi dans la liste. */
    accountCode?: string;
    /** Personne qui reçoit les espèces (obligatoire pour un décaissement manuel). */
    beneficiaryName?: string;
    beneficiaryPhone?: string;
    /** Opération saisie depuis la fenêtre de la caisse coffre (droit déjà contrôlé). */
    coffre?: boolean;
  },
) {
  if (!(input.amount > 0)) throw new Error("Montant invalide.");
  if (input.direction === "OUT" && !input.reason?.trim()) {
    throw new Error("Un motif est obligatoire pour un décaissement.");
  }
  // Tout mouvement manuel est comptabilisé : le compte SYSCOHADA est obligatoire.
  const out = input.direction === "OUT";
  const account = input.accountCode ? await resolveCounterpart(ctx.companyId, input.accountCode, out) : null;
  if (!account) throw new Error("Choisissez le compte SYSCOHADA dans la liste.");
  const party = cleanParty(input.beneficiaryName, input.beneficiaryPhone);
  if (out && !party.name) throw new Error("Saisissez le nom et le prénom du bénéficiaire.");

  return prisma.$transaction(async (tx) => {
    await lockRow(tx, "cash_sessions", input.sessionId);
    const session = await tx.cashSession.findFirst({
      where: { id: input.sessionId },
      include: { register: { include: { agency: { select: { name: true } } } } },
    });
    if (!session) throw new Error("Session introuvable.");
    if (session.register.agencyId !== ctx.agencyId) throw new Error("Session hors de votre agence.");
    if (session.register.code === COFFRE_CODE && !input.coffre) throw new Error("Les opérations du coffre se saisissent dans Trésorerie → Caisse coffre.");
    if (session.status !== SessionStatus.OPEN) throw new Error("Session déjà clôturée.");

    if (out) {
      const moves = await tx.cashMovement.findMany({ where: { sessionId: session.id }, select: { direction: true, amount: true } });
      const balance = moves.reduce((s, m) => s + (m.direction === "IN" ? 1 : -1) * Number(m.amount), Number(session.openingAmount));
      if (input.amount > balance + 0.005) throw new Error(`Solde de caisse insuffisant (${Math.round(balance * 100) / 100} FCFA).`);
    }
    if (!out && account.code === CAPITAL_ACCOUNT) await assertCapitalContribution(tx, ctx.companyId, input.amount);

    const movement = await tx.cashMovement.create({
      data: {
        sessionId: session.id,
        direction: input.direction,
        amount: input.amount,
        reason: input.reason ?? null,
        reference: input.reference ?? `Cpte ${account.code}`,
        createdById: ctx.userId ?? null,
      },
    });
    if (party.name) await tx.companySetting.create({ data: { companyId: ctx.companyId, key: partyKey(movement.id), value: party } });
    // Libellé de l'écriture : agence, caisse et auteur de l'opération.
    const author = ctx.userId ? await tx.user.findUnique({ where: { id: ctx.userId }, select: { name: true } }) : null;
    const origin = `${session.register.agency.name} · ${session.register.name}${author?.name ? ` — par ${author.name}` : ""}`;
    await postCashEntry(tx, ctx, {
      direction: input.direction, account, amount: input.amount, sourceId: movement.id,
      sourceType: out ? "cash_expense" : "cash_receipt",
      label: `${out ? "Dépense" : "Recette"} ${origin} — ${input.reason?.trim() || account.label}`,
    });
    await logAudit({
        companyId: ctx.companyId,
        userId: ctx.userId ?? null,
        agencyId: ctx.agencyId,
        action: "create",
        entity: "cash_movement",
        entityId: movement.id,
        detail: `${input.direction === "IN" ? "Entrée" : "Sortie"} caisse ${input.amount} FCFA — ${input.reason ?? ""}`,
      }, tx);
    return movement;
  });
}

// ─── Enregistrement d'un encaissement espèces dans la session ouverte ───────
// Appelé par le workflow de vente quand le paiement est en espèces et qu'une
// session est ouverte sur une caisse de l'agence.

export async function recordCashReceipt(
  tx: Prisma.TransactionClient,
  ctx: { companyId: string; agencyId: string; userId?: string | null },
  input: { amount: number; reference?: string; reason?: string },
) {
  // Plusieurs caisses possibles par agence : on rattache à la première caisse
  // ayant une session ouverte (et non à la première caisse active, qui peut
  // n'avoir aucune session).
  const registers = await tx.cashRegister.findMany({
    where: { agencyId: ctx.agencyId, isActive: true, ...notCoffre },
    orderBy: { code: "asc" },
  });
  for (const register of registers) {
    const session = await findOpenSession(tx, register.id);
    if (!session) continue;
    return tx.cashMovement.create({
      data: {
        sessionId: session.id,
        direction: "IN",
        amount: input.amount,
        reason: input.reason ?? "Encaissement vente",
        reference: input.reference ?? null,
        createdById: ctx.userId ?? null,
      },
    });
  }
  throw new Error("Aucune caisse ouverte : ouvrez une session de caisse avant tout encaissement en espèces.");
}

// ─── Sortie d'espèces d'un règlement fournisseur ────────────────────────────
// Tout décaissement passe au brouillard, quel que soit le profil qui le saisit :
// la sortie est portée par une caisse ouverte de l'agence (la sienne d'abord).

/** Caisses ouvertes de l'agence (coffre exclu) avec leur solde. */
async function openCashBalances(db: Prisma.TransactionClient | typeof prisma, agencyId: string, userId?: string | null) {
  const sessions = await db.cashSession.findMany({
    where: { status: SessionStatus.OPEN, register: { agencyId, isActive: true, ...notCoffre } },
    include: { movements: { select: { direction: true, amount: true } } },
    orderBy: { register: { code: "asc" } },
  });
  return sessions
    .map((s) => ({
      id: s.id,
      mine: s.openedById === userId,
      balance: s.movements.reduce((t, m) => t + (m.direction === "IN" ? 1 : -1) * Number(m.amount), Number(s.openingAmount)),
    }))
    .sort((a, b) => Number(b.mine) - Number(a.mine));
}

/** Première caisse ouverte capable de payer le montant ; sinon une erreur explicite. */
export async function payingCashSession(db: Prisma.TransactionClient | typeof prisma, agencyId: string, userId: string | null | undefined, amount: number) {
  const open = await openCashBalances(db, agencyId, userId);
  if (!open.length) throw new Error("Aucune caisse ouverte dans l'agence : ouvrez une session de caisse, ou réglez depuis la caisse coffre.");
  const session = open.find((s) => amount <= s.balance + 0.005);
  if (!session) throw new Error(`Solde de caisse insuffisant (${Math.round(Math.max(...open.map((s) => s.balance))).toLocaleString("fr-FR")} FCFA disponibles).`);
  return session.id;
}

export async function recordCashPayout(
  tx: Prisma.TransactionClient,
  ctx: { agencyId: string; userId?: string | null },
  input: { amount: number; reason: string; reference?: string | null },
) {
  const sessionId = await payingCashSession(tx, ctx.agencyId, ctx.userId, input.amount);
  await lockRow(tx, "cash_sessions", sessionId);
  // Relecture sous verrou : la caisse a pu être vidée ou clôturée entre-temps.
  const locked = (await openCashBalances(tx, ctx.agencyId, ctx.userId)).find((s) => s.id === sessionId);
  if (!locked || input.amount > locked.balance + 0.005) throw new Error("La caisse vient de changer : recommencez.");
  return tx.cashMovement.create({
    data: {
      sessionId, direction: "OUT", amount: input.amount,
      reason: input.reason.slice(0, 190), reference: input.reference ?? null, createdById: ctx.userId ?? null,
    },
  });
}

// ─── Clôture : solde théorique, comptage physique, écart ────────────────────

export async function closeCashSession(
  ctx: CashContext & { agencyIds?: string[] },
  input: { sessionId: string; countedAmount: number; note?: string; destination?: "bank" | "head_office" | "agency"; bankAccountId?: string; targetAgencyId?: string },
) {
  if (!(input.countedAmount >= 0)) throw new Error("Montant compté invalide.");
  const { createTransfer } = await import("@/lib/cash-transfers");
  const user = ctx.userId ? await prisma.user.findUnique({ where: { id: ctx.userId }, select: { name: true } }) : null;
  const coffre = input.countedAmount > 0.005 ? await ensureCoffre(ctx.companyId, ctx.userId) : undefined;
  return prisma.$transaction(async (tx) => {
    await lockRow(tx, "cash_sessions", input.sessionId);
    const session = await tx.cashSession.findFirst({
      where: { id: input.sessionId },
      include: { register: { include: { agency: true } }, movements: true },
    });
    if (!session) throw new Error("Session introuvable.");
    if (session.register.agencyId !== ctx.agencyId) throw new Error("Session hors de votre agence.");
    if (session.register.code === COFFRE_CODE) throw new Error("La caisse coffre ne se clôture pas.");
    if (session.status !== SessionStatus.OPEN) throw new Error("Session déjà clôturée.");

    let ins = 0;
    let outs = 0;
    for (const m of session.movements) {
      const amt = Number(m.amount);
      if (m.direction === "IN") ins += amt;
      else outs += amt;
    }
    const theoretical = Number(session.openingAmount) + ins - outs;
    const variance = Number(input.countedAmount) - theoretical;

    const updated = await tx.cashSession.update({
      where: { id: session.id },
      data: {
        status: SessionStatus.CLOSED,
        closedAt: new Date(),
        closedById: ctx.userId ?? null,
        closingAmount: input.countedAmount,
        theoreticalAmount: theoretical,
        variance,
      },
    });

    await logAudit({
        companyId: ctx.companyId,
        userId: ctx.userId ?? null,
        agencyId: ctx.agencyId,
        action: "close",
        entity: "cash_session",
        entityId: session.id,
        detail: `Clôture ${session.register.name} — théorique ${theoretical} / compté ${input.countedAmount} / écart ${variance} FCFA`,
      }, tx);

    if (Math.abs(variance) > 0.005) {
      // Écart de caisse : manquant en charge (658), excédent en produit (758).
      const short = variance < 0;
      await postCashEntry(tx, ctx, {
        direction: short ? "OUT" : "IN",
        account: short ? { code: "658", label: "Charges diverses" } : { code: "758", label: "Produits divers" },
        amount: Math.abs(variance), sourceType: "cash_variance", sourceId: session.id,
        label: `Écart de caisse (${short ? "manquant" : "excédent"}) — ${session.register.name}`,
      });
      await notify(
        {
          companyId: ctx.companyId,
          audience: `agency:${ctx.agencyId}`,
          type: "alert",
          title: `Écart de caisse ${variance > 0 ? "+" : ""}${variance.toLocaleString("fr-FR")} FCFA`,
          body: `${session.register.name} — théorique ${theoretical.toLocaleString("fr-FR")} / compté ${Number(input.countedAmount).toLocaleString("fr-FR")}${input.note ? ` — ${input.note}` : ""}`,
          href: "/caisses",
        },
        tx,
      );
    }

    // Fin de journée : tout l'argent compté part à la caisse coffre, la caisse finit à zéro.
    // La banque et les autres agences sont ensuite alimentées depuis le coffre.
    if (input.countedAmount > 0.005) {
      await createTransfer(
        tx,
        { companyId: ctx.companyId, agencyIds: [session.register.agencyId], userId: ctx.userId ?? null, userName: user?.name ?? "—" },
        session,
        { destination: "head_office", amount: input.countedAmount, coffre, closing: true },
      );
    }
    return updated;
  }, { timeout: 20000 });
}

// ─── Lectures ───────────────────────────────────────────────────────────────

export async function listRegisters(companyId: string, agencyIds: string[]) {
  // Rattrapage : une agence (hors dépôt) créée sans caisse reçoit sa caisse CA-01.
  const bare = await prisma.agency.findMany({
    where: { id: { in: agencyIds }, companyId, isActive: true, type: { not: "DEPOT" }, cashRegisters: { none: notCoffre } },
    select: { id: true, code: true },
  });
  for (const a of (await isGodReadOnly()) ? [] : bare) {
    await prisma.cashRegister.create({ data: { agencyId: a.id, code: "CA-01", name: `Caisse ${a.code}` } });
  }
  return prisma.cashRegister.findMany({
    where: { agencyId: { in: agencyIds }, isActive: true, ...notCoffre },
    include: { agency: true },
    orderBy: { code: "asc" },
  });
}

export async function listSessions(agencyIds: string[], take = 50) {
  return prisma.cashSession.findMany({
    where: { register: { agencyId: { in: agencyIds }, ...notCoffre } },
    include: {
      register: { include: { agency: true } },
      movements: { orderBy: { createdAt: "asc" } },
      _count: { select: { movements: true } },
    },
    orderBy: { openedAt: "desc" },
    take,
  });
}
