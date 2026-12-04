"use server";

import { revalidatePath } from "next/cache";
import { getSessionContext } from "@/lib/session";
import { canAccessDirection } from "@/lib/direction";
import { decideApproval, createDelegation, deleteDelegation } from "@/lib/approvals";
import { saveAlertRule } from "@/lib/direction";

async function requireDirection() {
  const ctx = await getSessionContext();
  if (!ctx || !ctx.companyId || !canAccessDirection(ctx)) {
    return { ctx: null as null, error: "Accès réservé à la direction." };
  }
  return { ctx, error: null as string | null };
}

export async function directionDecideAction(input: {
  requestId: string;
  decision: "APPROUVE" | "REFUSE";
  comment?: string;
}) {
  const { ctx, error } = await requireDirection();
  if (!ctx) return { ok: false, error };
  const res = await decideApproval(ctx, input.requestId, input.decision, input.comment);
  if (res.ok) {
    revalidatePath("/direction/validations");
    revalidatePath("/validation");
  }
  return res;
}

export async function directionDelegateAction(input: {
  fromUserId: string;
  toUserId: string;
  startsAt: string;
  endsAt: string;
  flowIds?: string;
}) {
  const { ctx, error } = await requireDirection();
  if (!ctx) return { ok: false, error };
  return createDelegation(ctx, input);
}

export async function directionDeleteDelegationAction(id: string) {
  const { ctx, error } = await requireDirection();
  if (!ctx) return { ok: false, error };
  return deleteDelegation(ctx, id);
}

export async function directionSaveAlertRuleAction(input: {
  code: string;
  enabled: boolean;
  threshold?: number | null;
  overdueDays?: number;
  severity?: string;
  audience?: string;
}) {
  const { ctx, error } = await requireDirection();
  if (!ctx || !ctx.companyId) return { ok: false, error };
  if (!ctx.can("reports", "edit")) return { ok: false, error: "Droit d'édition des rapports requis." };
  try {
    await saveAlertRule(ctx.companyId, input);
    revalidatePath("/direction/alertes");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Erreur." };
  }
}
