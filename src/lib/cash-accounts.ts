// Comptes SYSCOHADA de la caisse : ceux que l'on peut choisir à la saisie, et
// celui de chaque mouvement (versement, règlement, retrait…) pour le rapprocher
// du grand livre.

import { prisma } from "@/lib/prisma";
import {
  EXPENSE_ACCOUNTS,
  RECEIPT_ACCOUNTS,
  allowedCounterpart,
  expenseAccount,
  receiptAccount,
} from "@/lib/expense-accounts";

export interface AccountChoice {
  code: string;
  label: string;
  /** Mots qui retrouvent le compte quand on tape dans la liste. */
  keywords?: string;
}

/** Comptes usuels d'abord, puis tout le reste du plan comptable de l'entreprise. */
export async function counterpartChoices(companyId: string, direction: "IN" | "OUT"): Promise<AccountChoice[]> {
  const out = direction === "OUT";
  const frequent = out ? EXPENSE_ACCOUNTS : RECEIPT_ACCOUNTS;
  const known = new Set(frequent.map((a) => a.code));
  const plan = await prisma.account.findMany({
    where: { companyId, isActive: true },
    select: { code: true, label: true },
    orderBy: { code: "asc" },
  });
  return [
    ...frequent.map((a) => ({ code: a.code, label: a.label, keywords: a.keywords.join(" ") })),
    ...plan.filter((a) => !known.has(a.code) && allowedCounterpart(a.code, out)),
  ];
}

/** Compte choisi à l'écran : usuel, ou présent au plan de l'entreprise. */
export async function resolveCounterpart(companyId: string, code: string, out: boolean): Promise<{ code: string; label: string } | null> {
  const usual = (out ? expenseAccount : receiptAccount)(code);
  if (usual) return usual;
  if (!allowedCounterpart(code, out)) return null;
  return prisma.account.findFirst({ where: { companyId, code, isActive: true }, select: { code: true, label: true } });
}

export interface AccountRef {
  id: string | null;
  code: string;
  label: string;
}

interface Movement {
  id: string;
  reason: string | null;
  reference: string | null;
}

/** Comptes des mouvements passés par un autre mécanisme, d'après leur motif. */
function codeFromReason(reason: string): string | null {
  if (/^(annulation versement|réception versement|versement|recette de clôture)/i.test(reason)) return "585";
  if (/^fond de caisse/i.test(reason)) return "571";
  if (/^retrait/i.test(reason)) return "521";
  if (/^remboursement retour/i.test(reason)) return "411";
  if (/^(règlement|remboursement) fournisseur/i.test(reason)) return "401";
  if (/acompte|avance client/i.test(reason)) return "419";
  if (/^encaissement/i.test(reason)) return "411";
  return null;
}

/** Compte de contrepartie de chaque mouvement de caisse. */
export async function movementAccounts(companyId: string, movements: Movement[]): Promise<Map<string, AccountRef>> {
  const result = new Map<string, AccountRef>();
  if (!movements.length) return result;

  // Saisies manuelles : l'écriture du mouvement fait foi (la dernière après correction).
  const entries = await prisma.journalEntry.findMany({
    where: { companyId, sourceType: { in: ["cash_expense", "cash_receipt"] }, sourceId: { in: movements.map((m) => m.id) } },
    select: { sourceId: true, lines: { select: { account: { select: { code: true } } } } },
    orderBy: { createdAt: "asc" },
  });
  const posted = new Map<string, string>();
  for (const entry of entries) {
    const line = entry.lines.find((l) => !l.account.code.startsWith("57"));
    if (line) posted.set(entry.sourceId!, line.account.code);
  }

  const codes = new Map<string, string>();
  for (const m of movements) {
    const code = posted.get(m.id)
      ?? (m.reference?.startsWith("Cpte ") ? m.reference.slice(5) : null)
      ?? codeFromReason(m.reason ?? "");
    if (code) codes.set(m.id, code);
  }

  // Clients et fournisseurs : le compte auxiliaire, celui que porte le grand livre.
  const references = (collective: string) =>
    [...new Set(movements.flatMap((m) => (codes.get(m.id) === collective && m.reference ? [m.reference] : [])))];
  const [sales, purchases] = await Promise.all([
    prisma.salesDocument.findMany({ where: { companyId, reference: { in: references("411") } }, select: { reference: true, customerId: true } }),
    prisma.supplierInvoice.findMany({ where: { companyId, reference: { in: references("401") } }, select: { reference: true, supplierId: true } }),
  ]);
  const keys = [
    ...sales.map((d) => `aux.customer.${d.customerId}`),
    ...purchases.map((d) => `aux.supplier.${d.supplierId}`),
  ];
  const settings = keys.length
    ? await prisma.companySetting.findMany({ where: { companyId, key: { in: keys } }, select: { key: true, value: true } })
    : [];
  const aux = new Map(settings.flatMap((s) => (typeof s.value === "string" ? [[s.key, s.value] as const] : [])));
  const auxOf = new Map<string, string>();
  for (const d of sales) {
    const code = aux.get(`aux.customer.${d.customerId}`);
    if (code) auxOf.set(`411:${d.reference}`, code);
  }
  for (const d of purchases) {
    const code = aux.get(`aux.supplier.${d.supplierId}`);
    if (code) auxOf.set(`401:${d.reference}`, code);
  }
  for (const m of movements) {
    const code = codes.get(m.id);
    const precise = code && m.reference ? auxOf.get(`${code}:${m.reference}`) : undefined;
    if (precise) codes.set(m.id, precise);
  }

  const labels = await accountRefs(companyId, [...new Set(codes.values())]);
  for (const [id, code] of codes) result.set(id, labels.get(code)!);
  return result;
}

/** Intitulé (et identifiant, pour le lien vers le grand livre) de chaque code. */
export async function accountRefs(companyId: string, codes: string[]): Promise<Map<string, AccountRef>> {
  const rows = codes.length
    ? await prisma.account.findMany({ where: { companyId, code: { in: codes } }, select: { id: true, code: true, label: true } })
    : [];
  const byCode = new Map(rows.map((r) => [r.code, r]));
  return new Map(codes.map((code) => [code, byCode.get(code) ?? {
    id: null,
    code,
    label: expenseAccount(code)?.label ?? receiptAccount(code)?.label ?? "",
  }]));
}

/** Nom des auteurs des mouvements. */
export async function operatorNames(ids: (string | null)[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids.flatMap((id) => (id ? [id] : [])))];
  const users = unique.length ? await prisma.user.findMany({ where: { id: { in: unique } }, select: { id: true, name: true } }) : [];
  return new Map(users.map((u) => [u.id, u.name]));
}

/** Bénéficiaire d'un décaissement (réglage `cash.party.<mouvement>`). */
export const partyKey = (movementId: string) => `cash.party.${movementId}`;
export const cleanParty = (name?: string | null, phone?: string | null) => ({
  name: (name ?? "").replace(/\s+/g, " ").trim().slice(0, 120),
  phone: (phone ?? "").replace(/[^\d+ ]/g, "").trim().slice(0, 40),
});

/** « Nom · téléphone » de chaque mouvement qui a un bénéficiaire. */
export async function movementParties(companyId: string, ids: string[]): Promise<Map<string, string>> {
  if (!ids.length) return new Map();
  const rows = await prisma.companySetting.findMany({
    where: { companyId, key: { in: ids.map(partyKey) } },
    select: { key: true, value: true },
  });
  return new Map(rows.map((r) => {
    const v = r.value as { name?: string; phone?: string } | null;
    return [r.key.slice(partyKey("").length), [v?.name, v?.phone].filter(Boolean).join(" · ")] as const;
  }));
}
