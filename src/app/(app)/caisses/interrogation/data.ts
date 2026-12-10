import { prisma } from "@/lib/prisma";
import { PAYMENT_METHOD_LABEL } from "@/lib/cash";
import { COUNTER_CUSTOMER_CODE } from "@/lib/sales";
import { customerFiscalMap, type RecipientType } from "@/lib/sfec";
import { loadSaleLines, listSalesReps, type SaleLine } from "@/lib/sales-reps";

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

export interface CashMovementQueryRow {
  id: string;
  date: string;
  agency: string;
  register: string;
  session: string;
  direction: "IN" | "OUT";
  reason: string;
  reference: string;
  operator: string;
  amount: number;
}

export interface CashMovementQueryResult {
  rows: CashMovementQueryRow[];
  totalCount: number;
  totalIn: number;
  totalOut: number;
  truncated: boolean;
}

export async function loadCashMovements(input: {
  companyId: string;
  agencyIds: string[];
  range: { gte: Date; lt: Date };
  registerId: string;
  direction: "" | "IN" | "OUT";
}): Promise<CashMovementQueryResult> {
  if (!input.agencyIds.length) return { rows: [], totalCount: 0, totalIn: 0, totalOut: 0, truncated: false };

  const where = {
    createdAt: input.range,
    ...(input.direction ? { direction: input.direction } : {}),
    session: {
      register: {
        agencyId: { in: input.agencyIds },
        agency: { companyId: input.companyId },
        ...(input.registerId ? { id: input.registerId } : {}),
      },
    },
  };
  const [movements, totals, totalCount] = await Promise.all([
    prisma.cashMovement.findMany({
      where,
      select: {
        id: true,
        createdAt: true,
        direction: true,
        amount: true,
        reason: true,
        reference: true,
        createdById: true,
        session: {
          select: {
            status: true,
            register: {
              select: {
                code: true,
                name: true,
                agency: { select: { code: true, name: true } },
              },
            },
          },
        },
      },
      orderBy: { createdAt: "desc" },
      take: 5000,
    }),
    prisma.cashMovement.groupBy({
      by: ["direction"],
      where,
      _sum: { amount: true },
    }),
    prisma.cashMovement.count({ where }),
  ]);

  const userIds = [...new Set(movements.flatMap((m) => m.createdById ? [m.createdById] : []))];
  const users = userIds.length
    ? await prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } })
    : [];
  const userNames = new Map(users.map((u) => [u.id, u.name]));
  const rows = movements.map((movement) => {
    const amount = num(movement.amount);
    const direction: "IN" | "OUT" = movement.direction === "IN" ? "IN" : "OUT";
    return {
      id: movement.id,
      date: movement.createdAt.toISOString().slice(0, 16).replace("T", " "),
      agency: `${movement.session.register.agency.code} — ${movement.session.register.agency.name}`,
      register: `${movement.session.register.code} — ${movement.session.register.name}`,
      session: movement.session.status === "OPEN" ? "Ouverte" : "Clôturée",
      direction,
      reason: movement.reason ?? "—",
      reference: movement.reference ?? "—",
      operator: movement.createdById ? userNames.get(movement.createdById) ?? "—" : "—",
      amount,
    };
  });

  const totalIn = totals.find((row) => row.direction === "IN")?._sum.amount;
  const totalOut = totals.find((row) => row.direction === "OUT")?._sum.amount;
  return {
    rows,
    totalCount,
    totalIn: round(num(totalIn)),
    totalOut: round(num(totalOut)),
    truncated: totalCount > 5000,
  };
}
