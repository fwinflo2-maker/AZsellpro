"use server";

import { revalidatePath } from "next/cache";
import { getSessionContext } from "@/lib/session";
import { canManageClientAccounts } from "@/lib/classic-home";
import { findAccountHolder, grantPortalAccess, loginProblem, setPortalEnabled, suggestLogin } from "@/lib/customer-portal";
import { logAudit } from "@/lib/audit";
import { prisma } from "@/lib/prisma";
import { cleanBuyerName } from "@/lib/counter-buyers";

export interface AccountResult {
  ok: boolean;
  error?: string;
  login?: string;
  /** Mot de passe à transmettre ; absent quand il est conservé. */
  password?: string | null;
}

async function admin() {
  const ctx = await getSessionContext();
  return ctx && canManageClientAccounts(ctx) ? ctx : null;
}

const fail = (e: unknown): AccountResult => ({ ok: false, error: e instanceof Error ? e.message : "Erreur." });
const REFUSED: AccountResult = { ok: false, error: "Réservé à l'administrateur." };

/** Vérification pendant la saisie : null = identifiant disponible. */
export async function checkClientLoginAction(accountId: string, login: string): Promise<{ problem: string | null }> {
  const ctx = await admin();
  if (!ctx) return { problem: REFUSED.error! };
  return { problem: await loginProblem(ctx.companyId!, accountId, login) };
}

export async function suggestClientLoginAction(accountId: string): Promise<AccountResult> {
  const ctx = await admin();
  if (!ctx) return REFUSED;
  const holder = await findAccountHolder(ctx.companyId!, accountId);
  if (!holder) return { ok: false, error: "Client introuvable." };
  return { ok: true, login: await suggestLogin(ctx.companyId!, accountId, holder.name) };
}

export async function saveClientAccessAction(
  accountId: string,
  input: { login: string; password?: string; keepPassword?: boolean; mustChange?: boolean },
): Promise<AccountResult> {
  const ctx = await admin();
  if (!ctx) return REFUSED;
  try {
    const res = await grantPortalAccess(ctx.companyId!, accountId, input.login, ctx.dbUser?.id, {
      password: input.password, keepPassword: input.keepPassword, mustChange: input.mustChange,
    });
    await logAudit({
      companyId: ctx.companyId!, userId: ctx.dbUser?.id ?? null, action: "update", entity: "customer", entityId: accountId,
      detail: `Accès espace client enregistré (${res.email})`,
    });
    revalidatePath("/comptes-clients");
    return { ok: true, login: res.email, password: res.password };
  } catch (e) {
    return fail(e);
  }
}

export async function setClientAccessEnabledAction(accountId: string, enabled: boolean): Promise<AccountResult> {
  const ctx = await admin();
  if (!ctx) return REFUSED;
  try {
    await setPortalEnabled(ctx.companyId!, accountId, enabled, ctx.dbUser?.id);
    await logAudit({
      companyId: ctx.companyId!, userId: ctx.dbUser?.id ?? null, action: enabled ? "reactivate" : "deactivate", entity: "customer", entityId: accountId,
      detail: `Accès espace client ${enabled ? "réactivé" : "désactivé"}`,
    });
    revalidatePath("/comptes-clients");
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

/** Nom et téléphone d'un acheteur comptoir (ses ventes restent inchangées). */
export async function saveCounterBuyerAction(accountId: string, input: { name: string; phone: string }): Promise<AccountResult> {
  const ctx = await admin();
  if (!ctx) return REFUSED;
  try {
    const holder = await findAccountHolder(ctx.companyId!, accountId);
    if (holder?.kind !== "counter") return { ok: false, error: "Client comptoir introuvable." };
    const name = cleanBuyerName(input.name);
    if (!name) return { ok: false, error: "Le nom est obligatoire." };
    const key = name.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().slice(0, 191);
    const phone = input.phone.replace(/[^\d+]/g, "").slice(0, 64) || null;
    await prisma.$executeRaw`
      UPDATE counter_buyers SET name = ${name}, name_key = ${key}, phone = ${phone}
      WHERE id = ${accountId.replace(/^buyer-/, "")} AND company_id = ${ctx.companyId!}`;
    await logAudit({
      companyId: ctx.companyId!, userId: ctx.dbUser?.id ?? null, action: "update", entity: "customer", entityId: accountId,
      detail: `Client comptoir modifié : ${holder.name} → ${name}`,
    });
    revalidatePath("/comptes-clients");
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}
