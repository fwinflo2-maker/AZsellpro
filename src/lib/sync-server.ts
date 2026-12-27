import { DocStatus, DocType, Prisma } from "@prisma/client";
import { auxAccountCode } from "@/lib/tiers-accounts";
import { prisma } from "@/lib/prisma";
import { hashToken, signAccessToken, signRefreshToken, verifyRefreshToken, REFRESH_TTL_SECONDS } from "@/lib/jwt";
import { logAudit } from "@/lib/audit";
import { notify } from "@/lib/notifications";
import { nextReference } from "@/lib/refs";
import { isService } from "@/lib/item-rules";
import { postJournalEntry } from "@/lib/accounting";
import { computeLines, registerCustomerPayment, resolveSalesAccounts } from "@/lib/sales";
import {
  computeRangeBounds,
  formatRangeRef,
  hashFingerprint,
  reconcileOfflinePrice,
  validateSyncOpInput,
  type SyncOpInput,
} from "@/lib/sync-helpers";
import { principalIds } from "@/lib/principal-admin";

// ─── Enregistrement & rotation de jetons d'appareils ─────────────────────────

/** Jeton le plus récent d'abord ; on garde les deux derniers (colonne de 191 caractères). */
function pushRefreshHash(current: string | null | undefined, next: string): string {
  const others = (current ?? "").split(",").filter((h) => h && h !== next);
  return [next, ...others].slice(0, 2).join(",");
}

export async function registerOrLoginDevice(params: {
  companyId: string;
  userId: string;
  agencyId?: string | null;
  deviceName: string;
  platform?: string;
  fingerprint: string;
}) {
  // Plusieurs utilisateurs peuvent se connecter sur la même machine : si le poste
  // appartient déjà à un autre utilisateur, ce compte reçoit sa propre fiche
  // (sinon chaque connexion écrasait le jeton de l'autre session).
  const baseHash = hashFingerprint(params.fingerprint);
  let fpHash = baseHash;
  let existing = await prisma.device.findUnique({
    where: { companyId_fingerprintHash: { companyId: params.companyId, fingerprintHash: baseHash } },
  });
  if (existing && existing.userId !== params.userId) {
    fpHash = hashFingerprint(`${params.fingerprint}|${params.userId}`);
    existing = await prisma.device.findUnique({
      where: { companyId_fingerprintHash: { companyId: params.companyId, fingerprintHash: fpHash } },
    });
  }

  if (existing?.revokedAt) {
    // Révoqué par un administrateur : on reste bloqué. Révocation automatique
    // (jeton rejoué, sans administrateur) : la reconnexion avec mot de passe la lève.
    if (existing.revokedById) throw new Error("Cet appareil a été révoqué par un administrateur. Demandez sa réactivation.");
    existing = await prisma.device.update({ where: { id: existing.id }, data: { revokedAt: null } });
  }

  const device = existing
    ? await prisma.device.update({
        where: { id: existing.id },
        data: {
          userId: params.userId,
          agencyId: params.agencyId ?? existing.agencyId,
          name: params.deviceName.trim().slice(0, 120) || existing.name,
          platform: params.platform?.trim().slice(0, 40) || existing.platform,
          lastSeenAt: new Date(),
        },
      })
    : await prisma.device.create({
        data: {
          companyId: params.companyId,
          userId: params.userId,
          agencyId: params.agencyId ?? null,
          name: params.deviceName.trim().slice(0, 120) || "Poste Windows",
          platform: params.platform?.trim().slice(0, 40) || "windows",
          fingerprintHash: fpHash,
          lastSeenAt: new Date(),
        },
      });

  const accessToken = signAccessToken({
    userId: params.userId,
    companyId: params.companyId,
    deviceId: device.id,
    agencyId: device.agencyId,
  });
  const refreshToken = signRefreshToken({
    userId: params.userId,
    companyId: params.companyId,
    deviceId: device.id,
  });

  await prisma.device.update({
    where: { id: device.id },
    data: {
      // Deux sessions du même compte sur la même machine restent valides.
      refreshTokenHash: pushRefreshHash(device.refreshTokenHash, hashToken(refreshToken)),
      refreshExpiresAt: new Date(Date.now() + REFRESH_TTL_SECONDS * 1000),
    },
  });

  if (!existing) {
    await logAudit({
      companyId: params.companyId,
      userId: params.userId,
      agencyId: device.agencyId,
      action: "create",
      entity: "device",
      entityId: device.id,
      detail: `Appareil Desktop enregistré : ${device.name} (${device.platform})`,
    });
  }

  return { device, accessToken, refreshToken };
}

export async function rotateDeviceRefreshToken(refreshToken: string) {
  const claims = verifyRefreshToken(refreshToken);
  if (!claims) {
    return { ok: false as const, status: 401, code: "INVALID_REFRESH", error: "Jeton de rafraîchissement invalide ou expiré." };
  }

  const device = await prisma.device.findFirst({
    where: { id: claims.did, companyId: claims.cid, userId: claims.sub },
  });
  if (!device) {
    return { ok: false as const, status: 401, code: "DEVICE_UNKNOWN", error: "Appareil introuvable." };
  }
  if (device.revokedAt) {
    return { ok: false as const, status: 403, code: "DEVICE_REVOKED", error: "Appareil révoqué." };
  }
  if (!device.refreshExpiresAt || device.refreshExpiresAt.getTime() < Date.now()) {
    return { ok: false as const, status: 401, code: "REFRESH_EXPIRED", error: "Session de rafraîchissement expirée." };
  }

  const presentedHash = hashToken(refreshToken);
  const known = (device.refreshTokenHash ?? "").split(",").filter(Boolean);
  if (!known.includes(presentedHash)) {
    // Jeton remplacé par une connexion plus récente : on demande de se reconnecter,
    // sans bloquer l'appareil (la reconnexion avec mot de passe reste possible).
    return { ok: false as const, status: 401, code: "INVALID_REFRESH", error: "Session expirée, reconnectez-vous." };
  }

  const user = await prisma.user.findFirst({
    where: { id: claims.sub, companyId: claims.cid, isActive: true },
    select: { id: true, companyId: true },
  });
  if (!user) {
    return { ok: false as const, status: 401, code: "USER_INACTIVE", error: "Compte désactivé." };
  }

  const nextAccess = signAccessToken({
    userId: device.userId,
    companyId: device.companyId,
    deviceId: device.id,
    agencyId: device.agencyId,
  });
  const nextRefresh = signRefreshToken({
    userId: device.userId,
    companyId: device.companyId,
    deviceId: device.id,
  });

  await prisma.device.update({
    where: { id: device.id },
    data: {
      refreshTokenHash: pushRefreshHash(known.filter((h) => h !== presentedHash).join(","), hashToken(nextRefresh)),
      refreshExpiresAt: new Date(Date.now() + REFRESH_TTL_SECONDS * 1000),
      lastSeenAt: new Date(),
    },
  });

  return {
    ok: true as const,
    deviceId: device.id,
    accessToken: nextAccess,
    refreshToken: nextRefresh,
  };
}

export async function listCompanyDevices(companyId: string) {
  const [devices, users, agencies] = await Promise.all([
    prisma.device.findMany({
      where: { companyId },
      orderBy: [{ revokedAt: "asc" }, { lastSeenAt: "desc" }],
    }),
    prisma.user.findMany({
      where: { companyId },
      select: { id: true, name: true, email: true },
    }),
    prisma.agency.findMany({
      where: { companyId },
      select: { id: true, code: true, name: true },
    }),
  ]);
  const hidden = new Set(await principalIds(companyId));
  const userMap = new Map(users.map((u) => [u.id, u]));
  const agencyMap = new Map(agencies.map((a) => [a.id, a]));
  return devices.filter((d) => !hidden.has(d.userId)).map((d) => ({
    id: d.id,
    name: d.name,
    platform: d.platform,
    fingerprintPrefix: d.fingerprintHash.slice(0, 10),
    userId: d.userId,
    userName: userMap.get(d.userId)?.name ?? "Utilisateur supprimé",
    userEmail: userMap.get(d.userId)?.email ?? "",
    agencyId: d.agencyId,
    agencyLabel: d.agencyId ? `${agencyMap.get(d.agencyId)?.code ?? "?"} · ${agencyMap.get(d.agencyId)?.name ?? ""}` : "Multi-agences",
    lastSeenAt: d.lastSeenAt,
    lastSyncAt: d.lastSyncAt,
    revokedAt: d.revokedAt,
    createdAt: d.createdAt,
  }));
}

export async function revokeDevice(companyId: string, deviceId: string, actorUserId?: string | null) {
  const device = await prisma.device.findFirst({ where: { id: deviceId, companyId } });
  if (!device) throw new Error("Appareil introuvable.");
  await prisma.device.update({
    where: { id: device.id },
    data: { revokedAt: new Date(), revokedById: actorUserId ?? null, refreshTokenHash: null },
  });
  await logAudit({
    companyId,
    userId: actorUserId ?? null,
    agencyId: device.agencyId,
    action: "revoke",
    entity: "device",
    entityId: device.id,
    detail: `Appareil « ${device.name} » révoqué`,
  });
}

export async function reactivateDevice(companyId: string, deviceId: string, actorUserId?: string | null) {
  const device = await prisma.device.findFirst({ where: { id: deviceId, companyId } });
  if (!device) throw new Error("Appareil introuvable.");
  await prisma.device.update({
    where: { id: device.id },
    data: { revokedAt: null, revokedById: null },
  });
  await logAudit({
    companyId,
    userId: actorUserId ?? null,
    agencyId: device.agencyId,
    action: "reactivate",
    entity: "device",
    entityId: device.id,
    detail: `Appareil « ${device.name} » réactivé`,
  });
}

// ─── Allocation de plages de numérotation anti-collision ────────────────────

export async function allocateNumberRange(params: {
  companyId: string;
  agencyId: string;
  deviceId: string;
  docType: string;
  fiscalYear?: number;
  blockSize?: number;
}) {
  const docType = params.docType.trim().toUpperCase().slice(0, 10) || "POS";
  const fiscalYear = params.fiscalYear ?? new Date().getFullYear();

  return prisma.$transaction(async (tx) => {
    const [lastRange, seq] = await Promise.all([
      tx.numberRange.findFirst({
        where: { companyId: params.companyId, agencyId: params.agencyId, docType, fiscalYear },
        orderBy: { endNum: "desc" },
      }),
      tx.documentSequence.findFirst({
        where: { companyId: params.companyId, docType, agencyId: { in: [params.agencyId, ""] } },
        orderBy: { agencyId: "desc" },
      }),
    ]);

    const highestNext = Math.max(
      1,
      lastRange ? lastRange.endNum + 1 : 1,
      seq ? seq.nextNumber : 1,
    );
    const bounds = computeRangeBounds(highestNext, params.blockSize ?? 100);
    const prefix = (seq?.prefix || docType).toUpperCase();

    const range = await tx.numberRange.create({
      data: {
        companyId: params.companyId,
        agencyId: params.agencyId,
        deviceId: params.deviceId,
        docType,
        fiscalYear,
        prefix,
        startNum: bounds.startNum,
        endNum: bounds.endNum,
        nextNum: bounds.nextNum,
      },
    });

    if (seq) {
      await tx.documentSequence.update({
        where: { id: seq.id },
        data: { nextNumber: bounds.endNum + 1 },
      });
    } else {
      await tx.documentSequence.create({
        data: {
          companyId: params.companyId,
          agencyId: params.agencyId,
          docType,
          prefix,
          nextNumber: bounds.endNum + 1,
          padding: 5,
          pattern: "{prefix}-{year}-{number}",
          lastResetYear: fiscalYear,
        },
      });
    }

    return {
      ...range,
      sampleFirst: formatRangeRef(prefix, fiscalYear, bounds.startNum),
      sampleLast: formatRangeRef(prefix, fiscalYear, bounds.endNum),
    };
  });
}

// ─── Pull incrémental (delta multi-agence borné) ────────────────────────────

export async function pullSyncDelta(params: {
  companyId: string;
  agencyIds: string[];
  since?: Date | null;
  limit?: number;
  deviceId?: string | null;
}) {
  const take = Math.min(500, Math.max(20, params.limit ?? Number(process.env.SYNC_BATCH_LIMIT ?? 200)));
  const since = params.since ?? null;
  const serverTime = new Date().toISOString();

  const [agencies, items, stockLevels, customers, suppliers, taxRates, recentDocuments] = await Promise.all([
    prisma.agency.findMany({
      where: { companyId: params.companyId, id: { in: params.agencyIds }, isActive: true },
      select: { id: true, code: true, name: true, type: true, address: true, phone: true },
    }),
    prisma.item.findMany({
      where: {
        companyId: params.companyId,
        ...(since ? { updatedAt: { gt: since } } : {}),
      },
      select: {
        id: true,
        sku: true,
        name: true,
        barcode: true,
        purchasePrice: true,
        salePrice: true,
        minStock: true,
        isActive: true,
        updatedAt: true,
        category: { select: { id: true, name: true } },
        unit: { select: { id: true, code: true, label: true } },
      },
      orderBy: { updatedAt: "asc" },
      take,
    }),
    prisma.stockLevel.findMany({
      where: {
        agencyId: { in: params.agencyIds },
      },
      select: { id: true, agencyId: true, itemId: true, quantity: true },
      orderBy: { id: "asc" },
      take,
    }),
    prisma.customer.findMany({
      where: {
        companyId: params.companyId,
        ...(since ? { createdAt: { gt: since } } : {}),
      },
      select: { id: true, code: true, name: true, phone: true, email: true, creditLimit: true, isActive: true, createdAt: true },
      orderBy: { createdAt: "asc" },
      take,
    }),
    prisma.supplier.findMany({
      where: {
        companyId: params.companyId,
        ...(since ? { createdAt: { gt: since } } : {}),
      },
      select: { id: true, code: true, name: true, phone: true, email: true, isActive: true, createdAt: true },
      orderBy: { createdAt: "asc" },
      take,
    }),
    prisma.taxRate.findMany({
      where: { companyId: params.companyId, isActive: true },
      select: { id: true, code: true, label: true, rate: true, type: true },
    }),
    prisma.salesDocument.findMany({
      where: {
        companyId: params.companyId,
        agencyId: { in: params.agencyIds },
        ...(since ? { updatedAt: { gt: since } } : {}),
      },
      select: {
        id: true,
        agencyId: true,
        type: true,
        status: true,
        reference: true,
        customerId: true,
        total: true,
        paidAmount: true,
        issueDate: true,
        updatedAt: true,
      },
      orderBy: { updatedAt: "asc" },
      take,
    }),
  ]);

  if (params.deviceId) {
    await prisma.device
      .update({ where: { id: params.deviceId }, data: { lastSyncAt: new Date() } })
      .catch(() => undefined);
  }

  return {
    serverTime,
    hasMore:
      items.length === take ||
      stockLevels.length === take ||
      customers.length === take ||
      recentDocuments.length === take,
    agencies,
    items: items.map((i) => ({
      ...i,
      purchasePrice: Number(i.purchasePrice),
      salePrice: Number(i.salePrice),
      minStock: Number(i.minStock),
    })),
    stockLevels: stockLevels.map((s) => ({ ...s, quantity: Number(s.quantity) })),
    customers: customers.map((c) => ({ ...c, creditLimit: Number(c.creditLimit) })),
    suppliers,
    taxRates: taxRates.map((t) => ({ ...t, rate: Number(t.rate) })),
    recentDocuments: recentDocuments.map((d) => ({
      ...d,
      total: Number(d.total),
      paidAmount: Number(d.paidAmount),
    })),
  };
}

// ─── Push idempotent & résolution de conflits ───────────────────────────────

export interface SyncPushItemResult {
  idempotencyKey: string;
  entity: string;
  status: "APPLIED" | "REJECTED" | "CONFLICT";
  deduplicated?: boolean;
  serverId?: string | null;
  serverRef?: string | null;
  warnings?: string[];
  error?: string | null;
}

async function applyPosSaleOp(params: {
  companyId: string;
  userId: string;
  agencyId: string;
  op: SyncOpInput;
}): Promise<{ serverId: string; serverRef: string; warnings: string[] }> {
  const { payload, agencyId } = { payload: params.op.payload, agencyId: params.agencyId };
  const rawLines = Array.isArray(payload.lines) ? payload.lines : [];
  if (!rawLines.length) throw new Error("Vente POS sans ligne.");

  const warnings: string[] = [];

  return prisma.$transaction(async (tx) => {
    const itemIds = rawLines
      .map((l) => (l && typeof l === "object" ? String((l as Record<string, unknown>).itemId ?? "") : ""))
      .filter(Boolean);
    const dbItems = await tx.item.findMany({
      where: { companyId: params.companyId, id: { in: itemIds } },
    });
    const itemMap = new Map(dbItems.map((i) => [i.id, i]));

    const lines = rawLines.map((raw) => {
      const r = raw as Record<string, unknown>;
      const itemId = String(r.itemId ?? "");
      const item = itemMap.get(itemId);
      if (!item) throw new Error(`Article inconnu (${itemId}).`);
      const quantity = Number(r.quantity ?? 0);
      if (!(quantity > 0)) throw new Error(`Quantité invalide pour ${item.name}.`);
      const clientUnitPrice = r.unitPrice != null ? Number(r.unitPrice) : undefined;
      const reconciled = reconcileOfflinePrice(Number(item.salePrice), clientUnitPrice);
      if (reconciled.mismatch) {
        warnings.push(`PRICE_MISMATCH:${item.sku}:${clientUnitPrice}->${reconciled.authoritativePrice}`);
      }
      return {
        itemId: item.id,
        description: item.name,
        quantity,
        unitPrice: reconciled.authoritativePrice,
        discount: Math.max(0, Number(r.discount ?? 0)),
        taxRate: Math.max(0, Number(r.taxRate ?? 0)),
      };
    });

    let customerId = typeof payload.customerId === "string" ? payload.customerId.trim() : "";
    if (customerId) {
      const c = await tx.customer.findFirst({ where: { id: customerId, companyId: params.companyId } });
      if (!c) customerId = "";
    }
    if (!customerId) {
      const walkin =
        (await tx.customer.findFirst({ where: { companyId: params.companyId, code: "COMPT-OIR" } })) ??
        (await tx.customer.create({
          data: {
            companyId: params.companyId,
            code: "COMPT-OIR",
            name: "Client comptoir",
            type: "CUSTOMER",
            creditLimit: 0,
            paymentTermsDays: 0,
          },
        }));
      customerId = walkin.id;
    }

    const totals = await computeLines(tx, params.companyId, lines);
    const discount = Math.max(0, Number(payload.discount ?? 0));
    const netSubtotal = Math.max(0, Math.round((totals.subtotal - discount) * 100) / 100);
    const effectiveRate = totals.subtotal > 0 ? totals.taxTotal / totals.subtotal : 0;
    const taxTotal = Math.round(netSubtotal * effectiveRate * 100) / 100;
    const centimes = totals.taxTotal > 0 ? Math.round((totals.centimes / totals.taxTotal) * taxTotal * 100) / 100 : 0;
    const total = Math.round((netSubtotal + taxTotal + centimes) * 100) / 100;

    // Référence hors ligne pré-allouée si valide et libre, sinon séquence serveur.
    let reference = typeof payload.clientRef === "string" ? payload.clientRef.trim() : "";
    if (reference) {
      const exists = await tx.salesDocument.findFirst({
        where: { companyId: params.companyId, reference },
        select: { id: true },
      });
      if (exists) {
        warnings.push(`REF_COLLISION_REASSIGNED:${reference}`);
        reference = "";
      }
    }
    if (!reference) {
      reference = await nextReference(tx, params.companyId, "FAC", null);
    }

    const method = (["cash", "bank", "mobile_money", "check"].includes(String(payload.method))
      ? String(payload.method)
      : "cash") as "cash" | "bank" | "mobile_money" | "check";
    const paidAmount = payload.paidAmount != null ? Math.min(total, Math.max(0, Number(payload.paidAmount))) : total;

    const doc = await tx.salesDocument.create({
      data: {
        companyId: params.companyId,
        agencyId,
        type: DocType.INVOICE,
        status: DocStatus.VALIDATED,
        reference,
        customerId,
        issueDate: params.op.clientCreatedAt ? new Date(params.op.clientCreatedAt) : new Date(),
        paymentMethod: method,
        subtotal: netSubtotal,
        discount,
        taxTotal,
        total,
        paidAmount: 0, // sera incrémenté par registerCustomerPayment si > 0
        validatedAt: new Date(),
        createdById: params.userId,
        lines: {
          create: totals.lines.map((l) => ({
            itemId: l.itemId,
            description: l.description,
            quantity: l.quantity,
            unitPrice: l.unitPrice,
            discount: l.discount,
            taxRate: l.taxRate,
            total: l.total,
          })),
        },
      },
    });

    // Déduction de stock : autorisée en caisse hors ligne avec alerte si négatif.
    for (const l of totals.lines) {
      // Une prestation de service n'a pas de stock : ni sortie ni mouvement.
      if (!l.itemId || isService(itemMap.get(l.itemId)?.type)) continue;
      const level = await tx.stockLevel.findUnique({
        where: { agencyId_itemId: { agencyId, itemId: l.itemId } },
      });
      const currentQty = Number(level?.quantity ?? 0);
      const nextQty = currentQty - l.quantity;
      if (level) {
        await tx.stockLevel.update({
          where: { agencyId_itemId: { agencyId, itemId: l.itemId } },
          data: { quantity: nextQty },
        });
      } else {
        await tx.stockLevel.create({
          data: { agencyId, itemId: l.itemId, quantity: nextQty },
        });
      }
      await tx.stockMovement.create({
        data: {
          companyId: params.companyId,
          agencyId,
          itemId: l.itemId,
          direction: "OUT",
          quantity: l.quantity,
          unitCost: itemMap.get(l.itemId)?.purchasePrice ?? 0,
          reason: "pos_sync",
          reference,
          createdById: params.userId,
        },
      });
      if (nextQty < 0) {
        warnings.push(`NEGATIVE_STOCK:${l.description}:${nextQty}`);
      }
    }

    if (warnings.some((w) => w.startsWith("NEGATIVE_STOCK:"))) {
      await notify(
        {
          companyId: params.companyId,
          audience: `agency:${agencyId}`,
          type: "alert",
          title: `Stock négatif après synchro POS (${reference})`,
          body: warnings.filter((w) => w.startsWith("NEGATIVE_STOCK:")).join(" · "),
          href: "/stocks",
        },
        tx,
      );
    }

    const { customerCode, revenueCode, vatCode, centimesCode } = await resolveSalesAccounts(tx, params.companyId);
    await postJournalEntry(tx, {
      companyId: params.companyId,
      journalCode: "VE",
      entryDate: doc.issueDate,
      reference,
      label: `Vente POS sync ${reference}`,
      sourceType: "invoice",
      sourceId: doc.id,
      agencyId,
      createdById: params.userId,
      lines: [
        { accountCode: await auxAccountCode(tx, params.companyId, "customer", doc.customerId, customerCode), debit: total, agencyId },
        { accountCode: revenueCode, credit: netSubtotal, agencyId },
        ...(taxTotal > 0 ? [{ accountCode: vatCode, credit: taxTotal, agencyId }] : []),
        ...(centimes > 0 ? [{ accountCode: centimesCode, credit: centimes, agencyId }] : []),
      ],
    });

    await logAudit(
      {
        companyId: params.companyId,
        userId: params.userId,
        agencyId,
        action: "sync_pos_sale",
        entity: "sales_document",
        entityId: doc.id,
        detail: `Vente POS synchronisée ${reference} (${total} FCFA)`,
      },
      tx,
    );

    return { serverId: doc.id, serverRef: reference, warnings, paidAmount, customerId, method };
  }).then(async (res) => {
    if (res.paidAmount > 0.005) {
      await registerCustomerPayment(
        { companyId: params.companyId, agencyId, userId: params.userId },
        {
          customerId: res.customerId,
          documentId: res.serverId,
          method: res.method,
          amount: res.paidAmount,
          reference: `POS ${res.serverRef}`,
        },
      );
    }
    return { serverId: res.serverId, serverRef: res.serverRef, warnings: res.warnings };
  });
}

export async function pushSyncOperations(params: {
  companyId: string;
  deviceId: string;
  userId: string;
  allowedAgencyIds: string[];
  defaultAgencyId?: string | null;
  operations: unknown[];
}): Promise<{ results: SyncPushItemResult[] }> {
  const maxBatch = Math.min(200, Math.max(10, Number(process.env.SYNC_BATCH_LIMIT ?? 200)));
  if (params.operations.length > maxBatch) {
    throw new Error(`Lot trop volumineux (max ${maxBatch} opérations par requête).`);
  }

  const results: SyncPushItemResult[] = [];

  for (const rawOp of params.operations) {
    const parsed = validateSyncOpInput(rawOp);
    if (!parsed.ok) {
      results.push({
        idempotencyKey: "invalid",
        entity: "unknown",
        status: "REJECTED",
        error: parsed.error,
      });
      continue;
    }

    const op = parsed.op;

    // 1. Idempotence : si déjà enregistrée pour cette société, rejoue le résultat exact.
    const existing = await prisma.syncOperation.findUnique({
      where: { companyId_idempotencyKey: { companyId: params.companyId, idempotencyKey: op.idempotencyKey } },
    });
    if (existing) {
      results.push({
        idempotencyKey: op.idempotencyKey,
        entity: existing.entity,
        status: existing.status as "APPLIED" | "REJECTED" | "CONFLICT",
        deduplicated: true,
        serverId: existing.serverId,
        serverRef: existing.serverRef,
        warnings: Array.isArray(existing.warnings) ? (existing.warnings as string[]) : undefined,
        error: existing.error,
      });
      continue;
    }

    const targetAgencyId = op.agencyId || params.defaultAgencyId || params.allowedAgencyIds[0] || "";
    if (!targetAgencyId || !params.allowedAgencyIds.includes(targetAgencyId)) {
      const rec = await prisma.syncOperation.create({
        data: {
          companyId: params.companyId,
          deviceId: params.deviceId,
          agencyId: targetAgencyId || null,
          userId: params.userId,
          idempotencyKey: op.idempotencyKey,
          entity: op.entity,
          opType: op.opType ?? "CREATE",
          payload: op.payload as Prisma.InputJsonValue,
          status: "REJECTED",
          error: "Agence non autorisée pour cet utilisateur.",
          clientCreatedAt: op.clientCreatedAt ? new Date(op.clientCreatedAt) : null,
        },
      });
      results.push({
        idempotencyKey: op.idempotencyKey,
        entity: op.entity,
        status: "REJECTED",
        serverId: rec.id,
        error: rec.error,
      });
      continue;
    }

    try {
      let status: "APPLIED" | "CONFLICT" = "APPLIED";
      let serverId: string | null = null;
      let serverRef: string | null = null;
      let warnings: string[] = [];
      let errorMsg: string | null = null;

      if (op.entity === "pos_sale") {
        const applied = await applyPosSaleOp({
          companyId: params.companyId,
          userId: params.userId,
          agencyId: targetAgencyId,
          op,
        });
        serverId = applied.serverId;
        serverRef = applied.serverRef;
        warnings = applied.warnings;
      } else if (op.entity === "customer_payment") {
        const documentId = String(op.payload.documentId ?? "");
        const amount = Number(op.payload.amount ?? 0);
        const method = (["cash", "bank", "mobile_money", "check"].includes(String(op.payload.method))
          ? String(op.payload.method)
          : "cash") as "cash" | "bank" | "mobile_money" | "check";

        const doc = await prisma.salesDocument.findFirst({
          where: { id: documentId, companyId: params.companyId },
        });
        if (!doc) throw new Error("Facture introuvable.");
        if (doc.status === DocStatus.PAID || doc.status === DocStatus.CANCELLED) {
          status = "CONFLICT";
          errorMsg = `Document déjà ${doc.status.toLowerCase()} côté serveur.`;
        } else {
          await registerCustomerPayment(
            { companyId: params.companyId, agencyId: targetAgencyId, userId: params.userId },
            {
              customerId: doc.customerId,
              documentId: doc.id,
              method,
              amount,
              reference: typeof op.payload.reference === "string" ? op.payload.reference : undefined,
            },
          );
          serverId = doc.id;
          serverRef = doc.reference;
        }
      } else if (op.entity === "cash_movement") {
        const direction = op.payload.direction === "OUT" ? "OUT" : "IN";
        const amount = Number(op.payload.amount ?? 0);
        const label = String(op.payload.label ?? "Mouvement hors ligne").trim();
        if (!(amount > 0)) throw new Error("Montant de mouvement invalide.");
        const openSession = await prisma.cashSession.findFirst({
          where: { status: "OPEN", register: { agencyId: targetAgencyId, code: { not: "COFFRE" }, agency: { companyId: params.companyId } } },
        });
        if (!openSession) {
          status = "CONFLICT";
          errorMsg = "Aucune session de caisse ouverte sur le serveur pour cette agence.";
        } else {
          const mv = await prisma.cashMovement.create({
            data: {
              sessionId: openSession.id,
              direction,
              amount,
              reason: label,
              reference: typeof op.payload.reference === "string" ? op.payload.reference : null,
              createdById: params.userId,
            },
          });
          serverId = mv.id;
        }
      } else if (op.entity === "stock_adjustment") {
        const itemId = String(op.payload.itemId ?? "");
        const delta = Number(op.payload.delta ?? 0);
        if (!itemId || delta === 0 || !Number.isFinite(delta)) throw new Error("Ajustement de stock invalide.");
        const item = await prisma.item.findFirst({ where: { id: itemId, companyId: params.companyId } });
        if (!item) throw new Error("Article introuvable.");
        if (isService(item.type)) throw new Error("Une prestation de service n'a pas de stock à ajuster.");
        await prisma.$transaction(async (tx) => {
          const existingLevel = await tx.stockLevel.findUnique({
            where: { agencyId_itemId: { agencyId: targetAgencyId, itemId } },
          });
          const nextQty = Number(existingLevel?.quantity ?? 0) + delta;
          if (existingLevel) {
            await tx.stockLevel.update({
              where: { agencyId_itemId: { agencyId: targetAgencyId, itemId } },
              data: { quantity: nextQty },
            });
          } else {
            await tx.stockLevel.create({ data: { agencyId: targetAgencyId, itemId, quantity: nextQty } });
          }
          const mv = await tx.stockMovement.create({
            data: {
              companyId: params.companyId,
              agencyId: targetAgencyId,
              itemId,
              direction: delta > 0 ? "IN" : "OUT",
              quantity: Math.abs(delta),
              unitCost: item.purchasePrice,
              reason: "sync_adjustment",
              reference: typeof op.payload.reference === "string" ? op.payload.reference : op.idempotencyKey,
              createdById: params.userId,
            },
          });
          serverId = mv.id;
        });
      }

      await prisma.syncOperation.create({
        data: {
          companyId: params.companyId,
          deviceId: params.deviceId,
          agencyId: targetAgencyId,
          userId: params.userId,
          idempotencyKey: op.idempotencyKey,
          entity: op.entity,
          opType: op.opType ?? "CREATE",
          payload: op.payload as Prisma.InputJsonValue,
          status,
          serverId,
          serverRef,
          warnings: warnings.length ? (warnings as Prisma.InputJsonValue) : undefined,
          error: errorMsg,
          clientCreatedAt: op.clientCreatedAt ? new Date(op.clientCreatedAt) : null,
        },
      });

      results.push({
        idempotencyKey: op.idempotencyKey,
        entity: op.entity,
        status,
        serverId,
        serverRef,
        warnings: warnings.length ? warnings : undefined,
        error: errorMsg,
      });
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Erreur de synchronisation.";
      await prisma.syncOperation
        .create({
          data: {
            companyId: params.companyId,
            deviceId: params.deviceId,
            agencyId: targetAgencyId,
            userId: params.userId,
            idempotencyKey: op.idempotencyKey,
            entity: op.entity,
            opType: op.opType ?? "CREATE",
            payload: op.payload as Prisma.InputJsonValue,
            status: "REJECTED",
            error: msg,
            clientCreatedAt: op.clientCreatedAt ? new Date(op.clientCreatedAt) : null,
          },
        })
        .catch(() => undefined);

      results.push({
        idempotencyKey: op.idempotencyKey,
        entity: op.entity,
        status: "REJECTED",
        error: msg,
      });
    }
  }

  await prisma.device
    .update({ where: { id: params.deviceId }, data: { lastSyncAt: new Date() } })
    .catch(() => undefined);

  return { results };
}
