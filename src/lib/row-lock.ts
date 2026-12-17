// Verrou de ligne : un double clic ou deux utilisateurs ne doivent pas traiter
// deux fois la même pièce (deux sorties de stock, deux règlements…).
//
// À appeler en PREMIÈRE instruction de la transaction : la seconde attend la
// première, puis lit son résultat (MySQL fige sa vue à la première lecture).

import { Prisma } from "@prisma/client";

type LockedTable =
  | "sales_documents" | "customers" | "supplier_invoices" | "purchase_orders"
  | "stock_transfers" | "stock_inventories" | "cash_sessions";

export async function lockRow(tx: Prisma.TransactionClient, table: LockedTable, id: string | null | undefined) {
  if (!id) return;
  await tx.$queryRaw`SELECT id FROM ${Prisma.raw(table)} WHERE id = ${id} FOR UPDATE`;
}
