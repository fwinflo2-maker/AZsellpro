import { prisma } from "@/lib/prisma";
import { PAYMENT_METHOD_LABEL } from "@/lib/cash";
import { COUNTER_CUSTOMER_CODE } from "@/lib/sales";
import { customerFiscalMap, type RecipientType } from "@/lib/sfec";
import { loadSaleLines, listSalesReps, type SaleLine } from "@/lib/sales-reps";
import { todayIso } from "@/lib/account-statement";
import { shownTransferCode } from "@/lib/cash-ledger-view";
import { notCoffre } from "@/lib/coffre";
import { safeTransferReferences } from "@/lib/cash-transfers";
import { accountRefs, movementAccounts, movementParties, operatorNames, type AccountRef } from "@/lib/cash-accounts";

export type SalesGroupBy = "article" | "category" | "family" | "customer" | "rep" | "agency" | "payment";
export type CustomerFamily = RecipientType | "counter";

export const SALES_GROUPS: { value: SalesGroupBy; label: string }[] = [
  { value: "article", label: "Article" },
  { value: "category", label: "Famille d’articles" },
  { value: "family", label: "Famille de clients" },
  { value: "customer", label: "Client / acheteur" },
  { value: "rep", label: "Vendeuse" },
  { value: "agency", label: "Agence" },
  { value: "payment", label: "Mode de règlement" },
];

export const CUSTOMER_FAMILY_LABELS: Record<CustomerFamily, string> = {
  individual: "Particulier",
  business: "Entreprise",
  government: "Administration / État",
  foreign: "Client étranger",
  counter: "Client comptoir",
};

export interface SalesQueryFilters {
  itemId: string;
  categoryId: string;
  customerId: string;
  repId: string;
  family: CustomerFamily | "";
}

export interface SalesGroupRow {
  key: string;
  reference: string;
  label: string;
  documents: number;
  creditNotes: number;
  quantity: number;
  amount: number;
  /** Pièces restantes en fin de période (article ou famille d'articles), sinon null. */
  stock: number | null;
}

export interface SalesDetailRow extends SaleLine {
  /** Pièces restantes en fin de période pour l'article, dans l'agence de la vente. */
  stock: number | null;
  customerLabel: string;
  familyLabel: string;
  categoryLabel: string;
  agencyLabel: string;
  repLabel: string;
  paymentLabel: string;
}

export interface SalesQueryResult {
  groups: SalesGroupRow[];
  details: SalesDetailRow[];
  totalLines: number;
  totalDocuments: number;
  totalCreditNotes: number;
  totalQuantity: number;
  totalAmount: number;
  truncated: boolean;
}

function isDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/**
 * Période demandée (écran et PDF). La date saisie n'est jamais ignorée :
 * « Au » seul ramène « Du » au début de son mois ; « Au » antérieur à « Du »
 * fait de même si « Du » était resté au 1er du mois, sinon inverse les dates.
 */
export function resolvePeriod(rawFrom: string, rawTo: string) {
  const today = todayIso();
  const monthStart = (day: string) => `${day.slice(0, 8)}01`;
  let from = isDate(rawFrom) ? rawFrom : "";
  let to = isDate(rawTo) ? rawTo : "";
  let adjusted = false;
  if (from && to && to < from) {
    adjusted = true;
    if (from === monthStart(today)) from = monthStart(to);
    else [from, to] = [to, from];
  }
  if (!from) from = monthStart(to || today);
  if (!to) to = from > today ? from : today;
  const end = new Date(`${to}T00:00:00.000Z`);
  end.setUTCDate(end.getUTCDate() + 1);
  return { from, to, adjusted, range: { gte: new Date(`${from}T00:00:00.000Z`), lt: end } };
}

/** Les mouvements de caisse sont horodatés : la journée est celle de Brazzaville (UTC+1). */
const localDays = (range: { gte: Date; lt: Date }) => ({
  gte: new Date(range.gte.getTime() - 3_600_000),
  lt: new Date(range.lt.getTime() - 3_600_000),
});
const movementTime = new Intl.DateTimeFormat("fr-FR", {
  timeZone: "Africa/Brazzaville", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit",
});

const num = (v: unknown) => Number(v ?? 0);
const round = (v: number) => Math.round(v * 100) / 100;
const detailLimit = 500;

interface SalesGroupAccumulator {
  key: string;
  reference: string;
  label: string;
  documents: Set<string>;
  creditNotes: Set<string>;
  quantity: number;
  amount: number;
}

/** Stock restant à la fin de la période : stock actuel moins les mouvements postérieurs. */
async function stockAtEnd(companyId: string, agencyIds: string[], end: Date) {
  const where = { agencyId: { in: agencyIds }, item: { companyId, type: "PRODUCT" as const } };
  const [levels, later] = await Promise.all([
    prisma.stockLevel.findMany({ where, select: { agencyId: true, itemId: true, quantity: true, item: { select: { categoryId: true } } } }),
    prisma.stockMovement.groupBy({
      by: ["agencyId", "itemId", "direction"],
      where: { companyId, agencyId: { in: agencyIds }, createdAt: { gte: end } },
      _sum: { quantity: true },
    }),
  ]);
  const delta = new Map<string, number>();
  for (const m of later) {
    const key = `${m.agencyId}:${m.itemId}`;
    delta.set(key, (delta.get(key) ?? 0) + (m.direction === "IN" ? 1 : -1) * num(m._sum.quantity));
  }
  const byAgencyItem = new Map<string, number>();
  const byItem = new Map<string, number>();
  const byCategory = new Map<string, number>();
  for (const level of levels) {
    const key = `${level.agencyId}:${level.itemId}`;
    const quantity = num(level.quantity) - (delta.get(key) ?? 0);
    const category = level.item.categoryId ?? "uncategorized";
    byAgencyItem.set(key, quantity);
    byItem.set(level.itemId, (byItem.get(level.itemId) ?? 0) + quantity);
    byCategory.set(category, (byCategory.get(category) ?? 0) + quantity);
  }
  return { byAgencyItem, byItem, byCategory };
}

export async function loadSalesQuery(input: {
  companyId: string;
  agencyIds: string[];
  range: { gte: Date; lt: Date };
  groupBy: SalesGroupBy;
  filters: SalesQueryFilters;
}): Promise<SalesQueryResult> {
  if (!input.agencyIds.length) {
    return { groups: [], details: [], totalLines: 0, totalDocuments: 0, totalCreditNotes: 0, totalQuantity: 0, totalAmount: 0, truncated: false };
  }

  const [loadedLines, fiscal, counterCustomer, agencies, categories, reps, stock] = await Promise.all([
    loadSaleLines(input.companyId, input.agencyIds, input.range),
    customerFiscalMap(input.companyId),
    prisma.customer.findFirst({
      where: { companyId: input.companyId, code: COUNTER_CUSTOMER_CODE },
      select: { id: true },
    }),
    prisma.agency.findMany({
      where: { companyId: input.companyId, id: { in: input.agencyIds } },
      select: { id: true, code: true, name: true },
    }),
    prisma.itemCategory.findMany({
      where: { companyId: input.companyId },
      select: { id: true, name: true },
    }),
    listSalesReps(input.companyId, { agencyIds: input.agencyIds }),
    stockAtEnd(input.companyId, input.agencyIds, input.range.lt),
  ]);
  const agencyNames = new Map(agencies.map((a) => [a.id, `${a.code} — ${a.name}`]));
  const categoryNames = new Map(categories.map((c) => [c.id, c.name]));
  const repNames = new Map(reps.map((r) => [r.id, r.name]));
  const familyOf = (customerId: string): CustomerFamily =>
    counterCustomer?.id === customerId ? "counter" : fiscal.get(customerId)?.recipientType ?? "individual";

  const lines = loadedLines.filter((line) =>
    (!input.filters.itemId || line.itemId === input.filters.itemId) &&
    (!input.filters.categoryId || line.categoryId === input.filters.categoryId) &&
    (!input.filters.customerId || line.customerId === input.filters.customerId) &&
    (!input.filters.repId || line.repId === input.filters.repId) &&
    (!input.filters.family || familyOf(line.customerId) === input.filters.family),
  );
  const groups = new Map<string, SalesGroupAccumulator>();
  const documents = new Set<string>();
  const creditNotes = new Set<string>();
  const detailRows: SalesDetailRow[] = [];
  let totalQuantity = 0;
  let totalAmount = 0;

  for (const line of lines) {
    const family = familyOf(line.customerId);
    const familyLabel = CUSTOMER_FAMILY_LABELS[family];
    const agencyLabel = agencyNames.get(line.agencyId) ?? "—";
    const repLabel = line.repId ? repNames.get(line.repId) ?? "—" : "Sans vendeuse";
    const categoryKey = line.categoryId ?? "uncategorized";
    const categoryLabel = line.categoryId ? categoryNames.get(line.categoryId) ?? "Catégorie supprimée" : "Sans catégorie";
    const paymentLabel = line.paymentMethod ? PAYMENT_METHOD_LABEL[line.paymentMethod] ?? line.paymentMethod : "Non renseigné";
    const customerLabel = line.buyerName ? `${line.buyerName} (comptoir)` : line.customerName;

    let key: string;
    let reference = "";
    let label: string;
    switch (input.groupBy) {
      case "article":
        key = line.itemId ?? `text:${line.label}`;
        reference = line.sku;
        label = line.label;
        break;
      case "category":
        key = categoryKey;
        label = categoryLabel;
        break;
      case "family":
        key = family;
        label = familyLabel;
        break;
      case "customer":
        key = line.buyerName
          ? `counter:${line.buyerName.normalize("NFKC").trim().toLocaleLowerCase("fr")}`
          : `customer:${line.customerId}`;
        label = customerLabel;
        break;
      case "rep":
        key = line.repId ?? "no-rep";
        label = repLabel;
        break;
      case "agency":
        key = line.agencyId;
        label = agencyLabel;
        break;
      case "payment":
        key = line.paymentMethod ?? "unknown";
        label = paymentLabel;
        break;
    }

    let group = groups.get(key);
    if (!group) {
      group = { key, reference, label, documents: new Set(), creditNotes: new Set(), quantity: 0, amount: 0 };
      groups.set(key, group);
    }
    group.documents.add(line.documentId);
    if (line.isCreditNote) group.creditNotes.add(line.documentId);
    group.quantity += line.quantity;
    group.amount += line.amount;

    documents.add(line.documentId);
    if (line.isCreditNote) creditNotes.add(line.documentId);
    totalQuantity += line.quantity;
    totalAmount += line.amount;
    detailRows.push({
      ...line,
      customerLabel,
      familyLabel,
      categoryLabel,
      agencyLabel,
      repLabel,
      paymentLabel,
      stock: line.itemId ? stock.byAgencyItem.get(`${line.agencyId}:${line.itemId}`) ?? null : null,
    });
  }

  const rows = [...groups.values()]
    .map((group) => ({
      key: group.key,
      reference: group.reference,
      label: group.label,
      documents: group.documents.size,
      creditNotes: group.creditNotes.size,
      quantity: round(group.quantity),
      amount: round(group.amount),
      stock: input.groupBy === "article" ? stock.byItem.get(group.key) ?? null
        : input.groupBy === "category" ? stock.byCategory.get(group.key) ?? null
        : null,
    }))
    .sort((a, b) => b.amount - a.amount || a.label.localeCompare(b.label, "fr"));

  detailRows.sort((a, b) => b.date.localeCompare(a.date) || b.reference.localeCompare(a.reference));
  return {
    groups: rows,
    details: detailRows.slice(0, detailLimit),
    totalLines: detailRows.length,
    totalDocuments: documents.size,
    totalCreditNotes: creditNotes.size,
    totalQuantity: round(totalQuantity),
    totalAmount: round(totalAmount),
    truncated: detailRows.length > detailLimit,
  };
}

export interface CashLedgerRow {
  id: string;
  /** Mouvement réel (modifiable) ; les lignes d'ouverture et d'écart sont calculées. */
  movementId: string | null;
  date: string;
  agency: string;
  register: string;
  direction: "IN" | "OUT";
  reason: string;
  reference: string;
  account: AccountRef | null;
  operator: string;
  /** « Nom · téléphone » du bénéficiaire d'un décaissement. */
  party: string;
  /** « vers … » ou « depuis … » : virement interne (autre caisse, coffre, banque), vide sinon. */
  transfer: string;
  amount: number;
  /** Solde du périmètre juste après cette ligne. */
  balanceAfter: number;
}

/** Arrêté d'une session : ce que la caisse doit contenir et ce qui a été compté. */
export interface CashClosure {
  id: string;
  agency: string;
  register: string;
  cashier: string;
  openedAt: string;
  /** null : encore ouverte à la fin de la période. */
  closedAt: string | null;
  theoretical: number;
  counted: number | null;
  gap: number | null;
}

export interface CashAccountTotal {
  account: AccountRef | null;
  count: number;
  in: number;
  out: number;
}

export interface CashLedger {
  /** Compte de caisse : débité à chaque entrée, crédité à chaque sortie. */
  cash: AccountRef | null;
  opening: number;
  closing: number;
  totalIn: number;
  totalOut: number;
  /** Part des recettes et des dépenses venant des virements internes (caisses et banque). */
  transferIn: number;
  transferOut: number;
  /** Lignes retenues par les filtres « sens » et « compte ». */
  rows: CashLedgerRow[];
  byAccount: CashAccountTotal[];
  closures: CashClosure[];
  totalCount: number;
  truncated: boolean;
}

/**
 * Argent présent en caisse à la fin de la période : fond d'ouverture plus
 * mouvements des sessions encore ouvertes à cet instant (la clôture verse
 * tout le montant compté, une session clôturée ne contient plus rien).
 */
export async function loadCashBalance(input: {
  companyId: string;
  agencyIds: string[];
  range: { gte: Date; lt: Date };
  registerId: string;
  /** Le brouillard porte sur les caisses, pas sur la caisse coffre. */
  withoutCoffre?: boolean;
}): Promise<number> {
  if (!input.agencyIds.length) return 0;
  const end = localDays(input.range).lt;
  const sessions = await prisma.cashSession.findMany({
    where: {
      openedAt: { lt: end },
      OR: [{ closedAt: null }, { closedAt: { gte: end } }],
      register: {
        agencyId: { in: input.agencyIds },
        agency: { companyId: input.companyId },
        ...(input.withoutCoffre ? notCoffre : {}),
        ...(input.registerId ? { id: input.registerId } : {}),
      },
    },
    select: { openingAmount: true, movements: { where: { createdAt: { lt: end } }, select: { direction: true, amount: true } } },
  });
  return round(sessions.reduce((total, s) =>
    total + num(s.openingAmount) + s.movements.reduce((sum, m) => sum + (m.direction === "IN" ? 1 : -1) * num(m.amount), 0), 0));
}

const rowLimit = 5000;

/**
 * Interrogation de caisse, présentée comme une interrogation de compte : solde
 * de départ, puis chaque opération avec sa contrepartie et le solde progressif.
 */
export async function loadCashLedger(input: {
  companyId: string;
  agencyIds: string[];
  range: { gte: Date; lt: Date };
  registerId: string;
  direction: "" | "IN" | "OUT";
  accountCode: string;
}): Promise<CashLedger> {
  const empty: CashLedger = { cash: null, opening: 0, closing: 0, totalIn: 0, totalOut: 0, transferIn: 0, transferOut: 0, rows: [], byAccount: [], closures: [], totalCount: 0, truncated: false };
  if (!input.agencyIds.length) return empty;
  const period = localDays(input.range);
  // Ce qui entre au coffre (et sa propre activité) reste au relevé de la caisse coffre.
  const register = {
    ...notCoffre,
    agencyId: { in: input.agencyIds },
    agency: { companyId: input.companyId },
    ...(input.registerId ? { id: input.registerId } : {}),
  };
  const [opening, sessions] = await Promise.all([
    loadCashBalance({ ...input, withoutCoffre: true, range: { gte: input.range.gte, lt: input.range.gte } }),
    prisma.cashSession.findMany({
      where: { register, openedAt: { lt: period.lt }, OR: [{ closedAt: null }, { closedAt: { gte: period.gte } }] },
      include: {
        register: { select: { code: true, name: true, agency: { select: { code: true, name: true } } } },
        movements: { orderBy: [{ createdAt: "asc" }, { id: "asc" }] },
      },
    }),
  ]);
  const inPeriod = (d: Date) => d >= period.gte && d < period.lt;
  // Les versements au coffre ne figurent pas au brouillard (ils restent dans le contrôle de caisse).
  const toSafe = await safeTransferReferences(input.companyId);
  const listed = (m: { createdAt: Date; reference: string | null }) => inPeriod(m.createdAt) && !toSafe.has(m.reference ?? "");
  const moved = sessions.flatMap((s) => s.movements.filter(listed));
  const [accounts, names, parties] = await Promise.all([
    movementAccounts(input.companyId, moved),
    operatorNames([...moved.map((m) => m.createdById), ...sessions.flatMap((s) => [s.openedById, s.closedById])]),
    movementParties(input.companyId, moved.map((m) => m.id)),
  ]);
  const fixed = await accountRefs(input.companyId, ["521", "571", "658", "758"]);

  // L'autre côté de chaque virement, même hors de la période ou de la caisse affichée.
  const isTransfer = /^(versement|recette de clôture|réception versement|annulation versement)/i;
  const references = [...new Set(moved.flatMap((m) => (m.reference && isTransfer.test(m.reason ?? "") ? [m.reference] : [])))];
  const opened = sessions.filter((s) => inPeriod(s.openedAt) && num(s.openingAmount) > 0);
  const floatReason = (name: string) => `Fond de caisse ${name}`.slice(0, 190);
  const legs = references.length || opened.length
    ? await prisma.cashMovement.findMany({
        where: {
          session: { register: { agency: { companyId: input.companyId } } },
          OR: [{ reference: { in: references } }, { direction: "OUT", reason: { in: opened.map((s) => floatReason(s.register.name)) } }],
        },
        select: { direction: true, amount: true, reason: true, reference: true, createdAt: true, session: { select: { registerId: true, register: { select: { code: true, name: true } } } } },
      })
    : [];
  const registerName = (r: { code: string; name: string }) => `${r.code} — ${r.name}`;
  /** Fond de caisse servi par une autre caisse (le coffre) : la sortie et l'ouverture se répondent. */
  const floats = new Map<string, string>();
  const floatTargets = new Map<string, string>();
  for (const s of opened) {
    const out = legs.find((l) => l.direction === "OUT" && l.reason === floatReason(s.register.name)
      && Math.abs(l.createdAt.getTime() - s.openedAt.getTime()) < 60_000 && num(l.amount) <= num(s.openingAmount) + 0.005);
    if (!out) continue;
    floats.set(`open:${s.id}`, `depuis ${registerName(out.session.register)}`);
    floatTargets.set(`${out.session.registerId}|${out.createdAt.getTime()}`, `vers ${registerName(s.register)}`);
  }
  /** « Versement banque X » → « la banque X » (destination sans seconde caisse). */
  const destination = (reason: string | null) => {
    const where = /^versement (.+)$/i.exec(reason ?? "")?.[1];
    return where ? where.replace(/^(banque|caisse|agence) /, "la $1 ").replace(/^la agence /, "l’agence ") : "";
  };
  const transferOf = (m: { id: string; direction: string; amount: unknown; reason: string | null; reference: string | null; createdAt: Date }, registerId: string) => {
    const reason = m.reason ?? "";
    if (m.direction === "OUT" && /^fond de caisse/i.test(reason)) return floatTargets.get(`${registerId}|${m.createdAt.getTime()}`) ?? "";
    // Retrait d'espèces à la banque vers la caisse.
    const withdrawal = /^retrait (.+?)( — .*)?$/i.exec(reason);
    if (m.direction === "IN" && withdrawal && accounts.get(m.id)?.code.startsWith("52")) return `depuis la banque ${withdrawal[1]}`;
    if (!m.reference || !isTransfer.test(reason)) return "";
    const other = legs.find((l) => l.reference === m.reference && l.direction !== m.direction && num(l.amount) === num(m.amount) && l.session.registerId !== registerId);
    if (other) return `${m.direction === "IN" ? "depuis" : "vers"} ${registerName(other.session.register)}`;
    if (m.direction === "OUT") return destination(reason) && `vers ${destination(reason)}`;
    // Annulation d'un envoi non reçu : la somme revient de sa destination.
    const sent = legs.find((l) => l.reference === m.reference && l.direction === "OUT" && destination(l.reason));
    return sent ? `depuis ${destination(sent.reason)} (annulation)` : "";
  };

  type Line = Omit<CashLedgerRow, "date" | "balanceAfter"> & { at: Date };
  const lines: Line[] = [];
  for (const s of sessions) {
    const where = {
      agency: `${s.register.agency.code} — ${s.register.agency.name}`,
      register: `${s.register.code} — ${s.register.name}`,
    };
    const computed = (id: string, at: Date, signed: number, reason: string, account: AccountRef | null, userId: string | null) => {
      if (Math.abs(signed) < 0.005 || !inPeriod(at)) return;
      lines.push({
        ...where, id, movementId: null, at, direction: signed > 0 ? "IN" : "OUT", amount: round(Math.abs(signed)),
        reason, reference: "—", account, operator: (userId && names.get(userId)) || "—", party: "", transfer: floats.get(id) ?? "",
      });
    };
    computed(`open:${s.id}`, s.openedAt, num(s.openingAmount), "Fond de caisse à l'ouverture", fixed.get("571")!, s.openedById);
    if (s.closedAt) {
      const variance = num(s.variance);
      computed(`gap:${s.id}`, s.closedAt, variance, variance < 0 ? "Écart de clôture (manquant)" : "Écart de clôture (excédent)",
        fixed.get(variance < 0 ? "658" : "758")!, s.closedById);
      // Anciennes clôtures sans versement : ce qui restait ne compte plus en caisse.
      const left = s.movements.reduce((t, m) => t + (m.direction === "IN" ? 1 : -1) * num(m.amount), num(s.openingAmount)) + variance;
      computed(`end:${s.id}`, new Date(s.closedAt.getTime() + 1000), -round(left), "Montant retiré à la clôture", null, s.closedById);
    }
    for (const m of s.movements) {
      if (!listed(m)) continue;
      lines.push({
        ...where, id: m.id, movementId: m.id, at: m.createdAt, direction: m.direction === "IN" ? "IN" : "OUT", amount: num(m.amount),
        reason: m.reason ?? "—", reference: m.reference && !m.reference.startsWith("Cpte ") ? m.reference : "—",
        account: accounts.get(m.id) ?? null, operator: (m.createdById && names.get(m.createdById)) || "—", party: parties.get(m.id) ?? "",
        transfer: transferOf(m, s.registerId),
      });
    }
  }
  // À la même seconde, la sortie d'un virement précède son entrée.
  for (const line of lines) {
    if (line.account?.code.startsWith("585")) line.account = fixed.get(shownTransferCode(line.reason, line.transfer))!;
  }
  lines.sort((a, b) => a.at.getTime() - b.at.getTime() || (a.direction === b.direction ? 0 : a.direction === "OUT" ? -1 : 1));

  const closures: CashClosure[] = [...sessions]
    .filter((s) => s.openedAt < period.lt)
    .sort((a, b) => a.openedAt.getTime() - b.openedAt.getTime())
    .map((s) => {
      const closed = !!s.closedAt && s.closedAt < period.lt;
      const computed = round(s.movements.filter((m) => m.createdAt < period.lt)
        .reduce((t, m) => t + (m.direction === "IN" ? 1 : -1) * num(m.amount), num(s.openingAmount)));
      return {
        id: s.id,
        agency: `${s.register.agency.code} — ${s.register.agency.name}`,
        register: `${s.register.code} — ${s.register.name}`,
        cashier: names.get(s.openedById) ?? "—",
        openedAt: movementTime.format(s.openedAt),
        closedAt: closed ? movementTime.format(s.closedAt!) : null,
        // Le théorique stocké est celui d'avant le versement de clôture.
        theoretical: closed && s.theoreticalAmount != null ? num(s.theoreticalAmount) : computed,
        counted: closed && s.closingAmount != null ? num(s.closingAmount) : null,
        gap: closed && s.variance != null ? num(s.variance) : null,
      };
    });

  let running = opening;
  let totalIn = 0;
  let totalOut = 0;
  let transferIn = 0;
  let transferOut = 0;
  const totals = new Map<string, CashAccountTotal>();
  const all: CashLedgerRow[] = lines.map(({ at, ...line }) => {
    const signed = line.direction === "IN" ? line.amount : -line.amount;
    running = round(running + signed);
    if (signed > 0) totalIn += line.amount;
    else totalOut += line.amount;
    if (line.transfer && signed > 0) transferIn += line.amount;
    else if (line.transfer) transferOut += line.amount;
    const key = line.account?.code ?? "";
    const total = totals.get(key) ?? { account: line.account, count: 0, in: 0, out: 0 };
    total.count += 1;
    if (signed > 0) total.in = round(total.in + line.amount);
    else total.out = round(total.out + line.amount);
    totals.set(key, total);
    return { ...line, date: movementTime.format(at), balanceAfter: running };
  });
  const rows = all.filter((r) =>
    (!input.direction || r.direction === input.direction) &&
    (!input.accountCode || r.account?.code === input.accountCode));
  return {
    cash: fixed.get("571") ?? null,
    opening,
    closing: running,
    totalIn: round(totalIn),
    totalOut: round(totalOut),
    transferIn: round(transferIn),
    transferOut: round(transferOut),
    rows: rows.slice(-rowLimit),
    byAccount: [...totals.values()].sort((a, b) => (a.account?.code ?? "~").localeCompare(b.account?.code ?? "~")),
    closures,
    totalCount: rows.length,
    truncated: rows.length > rowLimit,
  };
}
