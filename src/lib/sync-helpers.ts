import crypto from "node:crypto";

export const ALLOWED_SYNC_ENTITIES = [
  "pos_sale",
  "customer_payment",
  "cash_movement",
  "stock_adjustment",
] as const;

export type SyncEntity = (typeof ALLOWED_SYNC_ENTITIES)[number];

export interface SyncOpInput {
  idempotencyKey: string;
  entity: SyncEntity;
  opType?: "CREATE" | "UPDATE";
  agencyId?: string;
  clientCreatedAt?: string;
  payload: Record<string, unknown>;
}

export function hashFingerprint(raw: string): string {
  return crypto.createHash("sha256").update(raw.trim()).digest("hex");
}

export function clampRangeBlockSize(requested?: number | null): number {
  const envDefault = Number(process.env.SYNC_RANGE_SIZE ?? 100);
  const base = Number.isFinite(requested) && (requested ?? 0) > 0 ? Number(requested) : envDefault;
  return Math.min(500, Math.max(10, Math.round(base || 100)));
}

export function computeRangeBounds(
  currentHighestNext: number,
  blockSize: number,
): { startNum: number; endNum: number; nextNum: number } {
  const startNum = Math.max(1, Math.trunc(currentHighestNext));
  const size = clampRangeBlockSize(blockSize);
  const endNum = startNum + size - 1;
  return { startNum, endNum, nextNum: startNum };
}

export function formatRangeRef(prefix: string, fiscalYear: number, num: number, padding = 5): string {
  return `${prefix.toUpperCase()}-${fiscalYear}-${String(num).padStart(padding, "0")}`;
}

export function validateSyncOpInput(raw: unknown): { ok: true; op: SyncOpInput } | { ok: false; error: string } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, error: "Opération invalide (objet attendu)." };
  }
  const obj = raw as Record<string, unknown>;
  const key = typeof obj.idempotencyKey === "string" ? obj.idempotencyKey.trim() : "";
  if (!key || key.length > 120) {
    return { ok: false, error: "idempotencyKey manquant ou trop long." };
  }
  const entity = typeof obj.entity === "string" ? obj.entity.trim() : "";
  if (!ALLOWED_SYNC_ENTITIES.includes(entity as SyncEntity)) {
    return { ok: false, error: `Entité de synchronisation non prise en charge (${entity || "vide"}).` };
  }
  const opType = obj.opType === "UPDATE" ? "UPDATE" : "CREATE";
  if (!obj.payload || typeof obj.payload !== "object" || Array.isArray(obj.payload)) {
    return { ok: false, error: "payload objet requis." };
  }
  return {
    ok: true,
    op: {
      idempotencyKey: key,
      entity: entity as SyncEntity,
      opType,
      agencyId: typeof obj.agencyId === "string" ? obj.agencyId.trim() : undefined,
      clientCreatedAt: typeof obj.clientCreatedAt === "string" ? obj.clientCreatedAt : undefined,
      payload: obj.payload as Record<string, unknown>,
    },
  };
}

export function reconcileOfflinePrice(
  serverUnitPrice: number,
  clientUnitPrice: number | undefined,
): { authoritativePrice: number; mismatch: boolean } {
  const server = Math.round(serverUnitPrice * 100) / 100;
  if (clientUnitPrice == null || !Number.isFinite(clientUnitPrice)) {
    return { authoritativePrice: server, mismatch: false };
  }
  const client = Math.round(clientUnitPrice * 100) / 100;
  return {
    authoritativePrice: server,
    mismatch: Math.abs(server - client) > 1,
  };
}
